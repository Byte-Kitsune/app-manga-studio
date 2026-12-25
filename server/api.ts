import type { IncomingMessage, ServerResponse } from 'node:http';
import type {
  BackendStatus,
  GenerateRequest,
  LlmRequest,
  ProjectEvent,
  SaveProjectRequest,
  SettingsResponse,
  SettingsUpdate,
} from '../src/lib/llmTypes.ts';
import { exportBackup, importBackup } from './backup.ts';
import { claudeCliStatus } from './claudeCli.ts';
import { comfyStatus } from './comfy.ts';
import { HttpError } from './errors.ts';
import { generateImages } from './generate.ts';
import { runLlm } from './llm.ts';
import { handleMcp } from './mcp.ts';
import {
  events,
  getProject,
  getSettings,
  putImageFile,
  readImageFile,
  readThumbFile,
  saveProject,
  secretStatus,
  setSecrets,
  sniffImageType,
  updateSettings,
} from './storage.ts';

const MAX_JSON = 16 * 1024 * 1024;
const MAX_UPLOAD = 64 * 1024 * 1024;

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > limit) throw new HttpError(413, 'Request too large.');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function readJson<T>(req: IncomingMessage): Promise<T> {
  try {
    return JSON.parse((await readBody(req, MAX_JSON)).toString('utf8')) as T;
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'Invalid JSON.');
  }
}

const ALLOWED_HOSTS = new Set(
  ['localhost', '127.0.0.1', '[::1]', ...(process.env.ALLOWED_HOSTS ?? '').split(',')].map((h) => h.trim().toLowerCase()).filter(Boolean),
);

/** Against DNS rebinding: known host names only (add more via ALLOWED_HOSTS=a,b). */
export function isAllowedHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  return ALLOWED_HOSTS.has(hostHeader.toLowerCase().replace(/:\d+$/, ''));
}

/**
 * Protection against foreign websites writing to this local API through the browser (CSRF):
 * only content types a plain HTML form cannot send, and the Origin – if present – must match the host.
 */
function assertSafeWrite(req: IncomingMessage, types: string[] = ['application/json']) {
  const ct = (req.headers['content-type'] ?? '').toLowerCase();
  if (!types.some((t) => ct.startsWith(t))) throw new HttpError(415, `Content-Type must be ${types.join(' or ')}.`);
  const origin = req.headers.origin;
  if (origin) {
    let originHost = '';
    try {
      originHost = new URL(origin).host;
    } catch {
      /* invalid */
    }
    if (originHost !== req.headers.host) throw new HttpError(403, 'Foreign origin.');
  }
}

function clientIdOf(value: unknown): string {
  return typeof value === 'string' && /^[\w-]{1,64}$/.test(value) ? value : 'unknown';
}

/** `GET /api/events`: server-sent events whenever the project changes. */
function streamEvents(req: IncomingMessage, res: ServerResponse) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  const onProject = (e: ProjectEvent) => res.write(`event: project\ndata: ${JSON.stringify(e)}\n\n`);
  events.on('project', onProject);
  const heartbeat = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => {
    clearInterval(heartbeat);
    events.off('project', onProject);
  });
}

async function settingsResponse(): Promise<SettingsResponse> {
  return { settings: await getSettings(), secrets: await secretStatus() };
}

/** Connect-compatible middleware for `/api/*` and `/mcp` – used by the Vite dev server and the production server. */
export async function apiMiddleware(req: IncomingMessage, res: ServerResponse, next: () => void): Promise<void> {
  const url = req.url ?? '';
  const path = url.split('?')[0];
  if (!path.startsWith('/api/') && path !== '/mcp') return next();
  const method = req.method ?? 'GET';
  try {
    if (!isAllowedHost(req.headers.host)) throw new HttpError(403, `Host "${req.headers.host}" not allowed (set ALLOWED_HOSTS).`);

    // ---- MCP
    if (path === '/mcp') {
      if (method !== 'POST') {
        res.writeHead(405, { Allow: 'POST' }).end();
        return;
      }
      assertSafeWrite(req);
      return await handleMcp(req, res, await readJson(req));
    }

    // ---- status & settings
    if (path === '/api/status' && method === 'GET') {
      const status: BackendStatus = { claudeCli: await claudeCliStatus() };
      return send(res, 200, status);
    }
    if (path === '/api/comfy/status' && method === 'GET') return send(res, 200, await comfyStatus(await getSettings()));
    if (path === '/api/settings') {
      if (method === 'GET') return send(res, 200, await settingsResponse());
      if (method === 'PUT') {
        assertSafeWrite(req);
        const body = await readJson<SettingsUpdate>(req);
        if (body.settings) await updateSettings(body.settings);
        if (body.secrets) await setSecrets(body.secrets);
        return send(res, 200, await settingsResponse());
      }
    }

    // ---- project
    if (path === '/api/project') {
      if (method === 'GET') return send(res, 200, await getProject());
      if (method === 'PUT') {
        assertSafeWrite(req);
        const body = await readJson<SaveProjectRequest>(req);
        if (!body?.project || typeof body.baseRevision !== 'number') throw new HttpError(400, 'project/baseRevision missing.');
        const r = await saveProject(body.project, body.baseRevision, clientIdOf(body.clientId));
        return r.ok ? send(res, 200, { revision: r.revision }) : send(res, 409, { error: 'Project changed elsewhere.', revision: r.revision });
      }
    }
    if (path === '/api/events' && method === 'GET') return streamEvents(req, res);

    // ---- images
    const img = /^\/api\/images\/([A-Za-z0-9_-]{1,64})$/.exec(path);
    if (img) {
      if (method === 'GET') {
        const bytes = /\?(.*&)?thumb\b/.test(url) ? await readThumbFile(img[1]) : await readImageFile(img[1]);
        if (!bytes) throw new HttpError(404, 'Image not found.');
        res.writeHead(200, { 'Content-Type': sniffImageType(bytes), 'Cache-Control': 'private, max-age=31536000, immutable' });
        res.end(bytes);
        return;
      }
      if (method === 'PUT') {
        assertSafeWrite(req, ['image/']);
        await putImageFile(img[1], await readBody(req, MAX_UPLOAD));
        return send(res, 200, { id: img[1] });
      }
    }

    // ---- generation
    if (path === '/api/generate' && method === 'POST') {
      assertSafeWrite(req);
      const body = await readJson<GenerateRequest>(req);
      return send(res, 200, await generateImages(body, clientIdOf(body.clientId)));
    }
    if (path === '/api/llm' && method === 'POST') {
      assertSafeWrite(req);
      const body = await readJson<LlmRequest>(req);
      if (typeof body?.system !== 'string' || typeof body.prompt !== 'string' || !body.prompt) throw new HttpError(400, 'system/prompt missing.');
      const maxTokens = typeof body.maxTokens === 'number' ? Math.max(256, Math.min(body.maxTokens, 128_000)) : undefined;
      return send(res, 200, await runLlm({ system: body.system, prompt: body.prompt, maxTokens, temperature: body.temperature }));
    }

    // ---- backup
    if (path === '/api/backup') {
      if (method === 'GET') {
        const { zip, fileName } = await exportBackup();
        res.writeHead(200, {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
          'Cache-Control': 'no-store',
        });
        res.end(zip);
        return;
      }
      if (method === 'POST') {
        assertSafeWrite(req, ['application/zip', 'application/x-zip', 'application/octet-stream']);
        const url = new URL(req.url ?? '', 'http://x');
        const revision = await importBackup(await readBody(req, MAX_UPLOAD * 8), clientIdOf(url.searchParams.get('clientId')));
        return send(res, 200, { revision });
      }
    }

    send(res, 404, { error: 'Not found.' });
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    const message = e instanceof Error ? e.message : String(e);
    if (status >= 500) console.error('[api]', e);
    if (!res.headersSent) send(res, status, { error: message });
    else res.end();
  }
}
