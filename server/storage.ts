/**
 * File-based storage for the project, its images, generation settings and API keys.
 *
 *   $DATA_DIR/project.json   { revision, project }
 *   $DATA_DIR/images/<id>    raw image bytes (type is sniffed when served)
 *   $DATA_DIR/thumbs/<id>    small WebP previews, made on demand (safe to delete)
 *   $DATA_DIR/settings.json  GenerationSettings
 *   $DATA_DIR/secrets.json   API keys (mode 0600); environment variables take precedence
 *
 * All project writes go through one queue, bump the revision and emit a `project` event,
 * which the app receives via SSE (`GET /api/events`).
 */
import { EventEmitter } from 'node:events';
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { produce } from 'immer';
import sharp from 'sharp';
import type { GenerationSettings, Project, SecretName, SecretStatus } from '../src/types.ts';
import { DEFAULT_GENERATION_SETTINGS, emptyProject } from '../src/types.ts';
import { migrateProject } from '../src/lib/migrate.ts';
import type { ProjectEvent } from '../src/lib/llmTypes.ts';
import { HttpError } from './errors.ts';

export const DATA_DIR = resolve(process.env.DATA_DIR || 'data');
const PROJECT_FILE = join(DATA_DIR, 'project.json');
const SETTINGS_FILE = join(DATA_DIR, 'settings.json');
const SECRETS_FILE = join(DATA_DIR, 'secrets.json');
const IMAGES_DIR = join(DATA_DIR, 'images');
const THUMBS_DIR = join(DATA_DIR, 'thumbs');
const THUMB_WIDTH = 480;

export const events = new EventEmitter();
events.setMaxListeners(0);

async function readJsonFile<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

async function writeAtomic(file: string, data: string | Uint8Array, mode?: number): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmp, data, mode ? { mode } : undefined);
  await rename(tmp, file);
  if (mode) await chmod(file, mode);
}

/** Serializes all writes to the project file. */
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn);
  queue = run.catch(() => undefined);
  return run;
}

// ---------------------------------------------------------------- project

interface ProjectState {
  revision: number;
  project: Project | null;
}

let state: ProjectState | undefined;

async function loadState(): Promise<ProjectState> {
  if (!state) {
    const raw = await readJsonFile<{ revision: number; project: unknown }>(PROJECT_FILE);
    state = raw?.project ? { revision: raw.revision ?? 1, project: migrateProject(raw.project) } : { revision: 0, project: null };
  }
  return state;
}

async function commit(next: ProjectState, source: string): Promise<void> {
  await writeAtomic(PROJECT_FILE, JSON.stringify(next));
  state = next;
  const event: ProjectEvent = { revision: next.revision, source };
  events.emit('project', event);
}

export async function getProject(): Promise<ProjectState> {
  return loadState();
}

/** Returns the project, creating an empty one on first use. */
export async function requireProject(): Promise<Project> {
  const s = await loadState();
  if (s.project) return s.project;
  return (await mutateProject(() => {}, 'server')).project;
}

/** Full replace from the app. Rejected when `baseRevision` is outdated (optimistic locking). */
export function saveProject(
  project: Project,
  baseRevision: number,
  source: string,
): Promise<{ ok: true; revision: number } | { ok: false; revision: number }> {
  return exclusive(async () => {
    const s = await loadState();
    if (baseRevision !== s.revision) return { ok: false as const, revision: s.revision };
    const next = { revision: s.revision + 1, project: migrateProject(structuredClone(project)) };
    await commit(next, source);
    return { ok: true as const, revision: next.revision };
  });
}

/** Unconditional replace (backup import). */
export function replaceProject(project: Project, source: string): Promise<number> {
  return exclusive(async () => {
    const s = await loadState();
    const next = { revision: s.revision + 1, project };
    await commit(next, source);
    return next.revision;
  });
}

/** Applies `fn` to the latest project (immer draft). No write if nothing changed. */
export function mutateProject<T = void>(
  fn: (draft: Project) => T,
  source: string,
): Promise<{ revision: number; project: Project; result: T }> {
  return exclusive(async () => {
    const s = await loadState();
    const current = s.project ?? emptyProject();
    let result!: T;
    const next = produce(current, (d) => {
      result = fn(d as Project);
    });
    if (next === s.project) return { revision: s.revision, project: next, result };
    const nextState = { revision: s.revision + 1, project: next };
    await commit(nextState, source);
    return { revision: nextState.revision, project: next, result };
  });
}

// ---------------------------------------------------------------- images

const IMAGE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function assertImageId(id: string): void {
  if (!IMAGE_ID.test(id)) throw new HttpError(400, 'Invalid image ID.');
}

export async function putImageFile(id: string, bytes: Uint8Array): Promise<void> {
  assertImageId(id);
  await mkdir(IMAGES_DIR, { recursive: true });
  await writeAtomic(join(IMAGES_DIR, id), bytes);
  await rm(join(THUMBS_DIR, id), { force: true });
}

export async function readImageFile(id: string): Promise<Buffer | null> {
  assertImageId(id);
  try {
    return await readFile(join(IMAGES_DIR, id));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

const thumbJobs = new Map<string, Promise<Buffer | null>>();

/** Small WebP preview of an image; the original bytes if it cannot be resized. */
export function readThumbFile(id: string): Promise<Buffer | null> {
  assertImageId(id);
  let job = thumbJobs.get(id);
  if (!job) {
    job = makeThumb(id).finally(() => thumbJobs.delete(id));
    thumbJobs.set(id, job);
  }
  return job;
}

async function makeThumb(id: string): Promise<Buffer | null> {
  const file = join(THUMBS_DIR, id);
  try {
    return await readFile(file);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
  const bytes = await readImageFile(id);
  if (!bytes) return null;
  try {
    const small = await sharp(bytes).rotate().resize({ width: THUMB_WIDTH, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    await mkdir(THUMBS_DIR, { recursive: true });
    await writeAtomic(file, small);
    return small;
  } catch (e) {
    console.error(`Preview of image ${id} failed:`, e);
    return bytes;
  }
}

export function sniffImageType(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return 'image/webp';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  return 'application/octet-stream';
}

// ---------------------------------------------------------------- settings

export async function getSettings(): Promise<GenerationSettings> {
  const stored = (await readJsonFile<Partial<GenerationSettings>>(SETTINGS_FILE)) ?? {};
  return { ...DEFAULT_GENERATION_SETTINGS, ...stored };
}

/** Accepts only known keys with the same type as the default value. */
export async function updateSettings(patch: Record<string, unknown>): Promise<GenerationSettings> {
  const current = await getSettings();
  const next: Record<string, unknown> = { ...current };
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULT_GENERATION_SETTINGS)) throw new HttpError(400, `Unknown setting "${k}".`);
    if (typeof v !== typeof DEFAULT_GENERATION_SETTINGS[k as keyof GenerationSettings]) throw new HttpError(400, `Invalid value for "${k}".`);
    next[k] = v;
  }
  await writeAtomic(SETTINGS_FILE, JSON.stringify(next, null, 2));
  return next as unknown as GenerationSettings;
}

// ---------------------------------------------------------------- secrets

const SECRET_ENV: Record<SecretName, string> = { falKey: 'FAL_KEY', anthropicApiKey: 'ANTHROPIC_API_KEY' };

async function readSecrets(): Promise<Partial<Record<SecretName, string>>> {
  return (await readJsonFile<Partial<Record<SecretName, string>>>(SECRETS_FILE)) ?? {};
}

export async function getSecret(name: SecretName): Promise<string | undefined> {
  return process.env[SECRET_ENV[name]] || (await readSecrets())[name] || undefined;
}

export async function secretStatus(): Promise<Record<SecretName, SecretStatus>> {
  const file = await readSecrets();
  const out = {} as Record<SecretName, SecretStatus>;
  for (const name of Object.keys(SECRET_ENV) as SecretName[]) {
    const env = process.env[SECRET_ENV[name]];
    const value = env || file[name];
    out[name] = { set: Boolean(value), source: env ? 'env' : file[name] ? 'file' : null, hint: value ? `…${value.slice(-4)}` : undefined };
  }
  return out;
}

export async function setSecrets(patch: Partial<Record<SecretName, string>>): Promise<void> {
  const file = await readSecrets();
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in SECRET_ENV)) throw new HttpError(400, `Unknown secret "${k}".`);
    if (typeof v !== 'string') continue;
    if (v.trim()) file[k as SecretName] = v.trim();
    else delete file[k as SecretName];
  }
  await writeAtomic(SECRETS_FILE, JSON.stringify(file, null, 2), 0o600);
}
