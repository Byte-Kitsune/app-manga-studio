import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BackendStatus, Effort, LlmImage } from '../src/lib/llmTypes.ts';
import { HttpError } from './errors.ts';

const CLAUDE_BIN = process.env.CLAUDE_BIN || 'claude';
const DEFAULT_TIMEOUT_MS = Number(process.env.LLM_TIMEOUT_MS) || 10 * 60_000;

/**
 * Environment for the CLI process. In `claude -p` a set ANTHROPIC_API_KEY takes precedence over the
 * subscription login and would bill the API instead – so strip it unless explicitly wanted.
 */
function cliEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, DISABLE_AUTOUPDATER: '1' };
  if (process.env.CLAUDE_CLI_USE_API_KEY !== '1') {
    delete env.ANTHROPIC_API_KEY;
    delete env.ANTHROPIC_AUTH_TOKEN;
  }
  return env;
}

interface CliResult {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  total_cost_usd?: number;
  stop_reason?: string;
  modelUsage?: Record<string, unknown>;
}

function exec(args: string[], opts: { cwd?: string; stdin?: string; timeoutMs: number }): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(CLAUDE_BIN, args, { cwd: opts.cwd, env: cliEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5000).unref();
    }, opts.timeoutMs);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(
        e.code === 'ENOENT'
          ? new HttpError(503, `Claude CLI not found ("${CLAUDE_BIN}"). Is Claude Code installed and on the PATH?`)
          : e,
      );
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new HttpError(504, `Claude CLI did not answer within ${Math.round(opts.timeoutMs / 1000)} s.`));
      else resolve({ code, stdout, stderr });
    });
    child.stdin.on('error', () => {
      /* Process exited before stdin was flushed – the error arrives via close/error */
    });
    child.stdin.end(opts.stdin ?? '');
  });
}

export interface ClaudeCliRequest {
  system: string;
  prompt: string;
  image?: LlmImage;
  model?: string;
  effort?: Effort;
  timeoutMs?: number;
}

function imageMessage(prompt: string, image: LlmImage): string {
  const content = [
    { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.data } },
    { type: 'text', text: prompt },
  ];
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
}

/** The `result` event at the end of stream-json output (same fields as the plain JSON output). */
function lastResult(stdout: string): CliResult | undefined {
  const line = stdout.trim().split('\n').reverse().find((l) => l.includes('"type":"result"'));
  return line ? (JSON.parse(line) as CliResult) : undefined;
}

export async function runClaudeCli(req: ClaudeCliRequest): Promise<{ text: string; cost: number; model?: string }> {
  // Empty working directory: no CLAUDE.md, no project files in the context.
  const dir = await mkdtemp(join(tmpdir(), 'manga-studio-llm-'));
  try {
    const systemFile = join(dir, 'system.txt');
    await writeFile(systemFile, req.system, 'utf8');
    const args = [
      '-p',
      // Images only fit into a stream-json message; that mode also needs stream-json output.
      ...(req.image ? ['--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'] : ['--output-format', 'json']),
      '--system-prompt-file', systemFile,
      // Text generation only: no tools, no plugins/hooks/MCP/CLAUDE.md, no saved session.
      '--tools', '',
      '--safe-mode',
      '--strict-mcp-config',
      '--no-session-persistence',
      '--max-turns', '1',
    ];
    if (req.model) args.push('--model', req.model);
    if (req.effort) args.push('--effort', req.effort);

    const timeoutMs = Math.max(30_000, Math.min(req.timeoutMs ?? DEFAULT_TIMEOUT_MS, 60 * 60_000));
    // Prompt via stdin – with the story bible and chapters it quickly gets too long for an argument.
    const { code, stdout, stderr } = await exec(args, { cwd: dir, stdin: req.image ? imageMessage(req.prompt, req.image) : req.prompt, timeoutMs });

    let out: CliResult | undefined;
    try {
      out = req.image ? lastResult(stdout) : (JSON.parse(stdout) as CliResult);
    } catch {
      /* handled below */
    }
    if (!out) {
      const detail = (stderr || stdout).trim().slice(0, 600) || `exit code ${code}`;
      throw new HttpError(502, `Claude CLI returned no JSON: ${detail}`);
    }
    if (out.is_error || out.subtype !== 'success' || code !== 0) {
      const detail = (out.result || stderr || out.subtype || `exit code ${code}`).trim().slice(0, 600);
      throw new HttpError(502, `Claude CLI: ${detail}`);
    }
    const model = out.modelUsage ? Object.keys(out.modelUsage)[0] : undefined;
    return { text: out.result ?? '', cost: out.total_cost_usd ?? 0, model };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

let statusCache: { at: number; value: BackendStatus['claudeCli'] } | undefined;

async function isLoggedIn(): Promise<boolean | undefined> {
  try {
    const { stdout } = await exec(['auth', 'status'], { timeoutMs: 15_000 });
    return (JSON.parse(stdout) as { loggedIn?: boolean }).loggedIn;
  } catch {
    return undefined; // older CLI without `auth status`
  }
}

/** Checks whether the CLI can be run and is logged in (result cached for 30 s). */
export async function claudeCliStatus(): Promise<BackendStatus['claudeCli']> {
  if (statusCache && Date.now() - statusCache.at < 30_000) return statusCache.value;
  let value: BackendStatus['claudeCli'];
  try {
    const { code, stdout, stderr } = await exec(['--version'], { timeoutMs: 15_000 });
    value = code === 0 ? { available: true, version: stdout.trim(), loggedIn: await isLoggedIn() } : { available: false, error: (stderr || stdout).trim() };
  } catch (e) {
    value = { available: false, error: e instanceof Error ? e.message : String(e) };
  }
  statusCache = { at: Date.now(), value };
  return value;
}
