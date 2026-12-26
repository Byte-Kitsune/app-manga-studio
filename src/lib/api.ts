/**
 * Client for the Manga Studio backend. The project, images, generation settings and API keys
 * all live on the server; this tab keeps a working copy (see store.tsx).
 */
import type { ImageRef, Project } from '../types';
import { uid } from '../types';
import type {
  BackendStatus,
  ComfyStatus,
  GenerateRequest,
  GenerateResponse,
  ProjectEnvelope,
  ProjectEvent,
  SaveProjectResponse,
  SettingsResponse,
  SettingsUpdate,
} from './llmTypes';
import { t } from '../i18n';

/** Identifies this tab, so it can ignore change events it caused itself. */
export const CLIENT_ID = `tab-${uid()}`;

export class ConflictError extends Error {
  constructor(readonly revision: number) {
    super('conflict');
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new Error(t('common.backend.unreachable'));
  }
  const data = (await res.json().catch(() => null)) as (T & { error?: string; revision?: number }) | null;
  if (res.status === 409 && typeof data?.revision === 'number') throw new ConflictError(data.revision);
  if (!res.ok || !data) {
    if (res.status === 404 && !data?.error) throw new Error(t('common.backend.missing'));
    throw new Error(data?.error ?? t('common.backend.httpError', { status: res.status }));
  }
  return data;
}

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

// ---------------------------------------------------------------- project

export const fetchProject = () => request<ProjectEnvelope>('/api/project');

export const saveProject = (project: Project, baseRevision: number) =>
  request<SaveProjectResponse>('/api/project', json('PUT', { project, baseRevision, clientId: CLIENT_ID }));

/** Subscribes to project changes; returns an unsubscribe function. EventSource reconnects by itself. */
export function subscribeProjectEvents(onEvent: (e: ProjectEvent) => void, onReconnect: () => void): () => void {
  const es = new EventSource('/api/events');
  let opened = false;
  es.addEventListener('project', (m) => onEvent(JSON.parse((m as MessageEvent<string>).data) as ProjectEvent));
  es.onopen = () => {
    // After a reconnect we may have missed events.
    if (opened) onReconnect();
    opened = true;
  };
  return () => es.close();
}

// ---------------------------------------------------------------- settings & status

export const fetchSettings = () => request<SettingsResponse>('/api/settings');
export const updateServerSettings = (update: SettingsUpdate) => request<SettingsResponse>('/api/settings', json('PUT', update));

export async function fetchBackendStatus(): Promise<BackendStatus | null> {
  try {
    return await request<BackendStatus>('/api/status');
  } catch {
    return null;
  }
}

export async function fetchComfyStatus(): Promise<ComfyStatus | null> {
  try {
    return await request<ComfyStatus>('/api/comfy/status');
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- images

/** Display URL; falls back to the remote URL for images that could not be stored. */
export async function imageUrl(img: ImageRef): Promise<string | undefined> {
  return fullUrl(img);
}

export const fullUrl = (img: ImageRef): string => img.remoteUrl ?? `/api/images/${img.id}`;
/** Small preview for thumbnails and lists. */
export const thumbUrl = (img: ImageRef): string => img.remoteUrl ?? `/api/images/${img.id}?thumb`;

/** Most recently used full images; older ones are dropped so long chapters do not fill the memory. */
const elementCache = new Map<string, Promise<HTMLImageElement | null>>();
const MAX_ELEMENTS = 80;
/** Waiting times before a failed image is requested again. */
const RETRY_DELAYS = [300, 1000, 3000];

const loadOnce = (url: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = url;
  });

async function loadWithRetry(img: ImageRef): Promise<HTMLImageElement | null> {
  const url = await imageUrl(img);
  if (!url) return null;
  let el = await loadOnce(url);
  for (const delay of RETRY_DELAYS) {
    if (el) break;
    await new Promise((r) => setTimeout(r, delay));
    el = await loadOnce(url);
  }
  return el;
}

/** Loads an image as an HTMLImageElement (for canvas rendering). A failure is never remembered, so the next call tries again. */
export function imageElement(img: ImageRef): Promise<HTMLImageElement | null> {
  let p = elementCache.get(img.id);
  if (p) {
    elementCache.delete(img.id);
    elementCache.set(img.id, p);
  } else {
    const job = loadWithRetry(img);
    p = job;
    elementCache.set(img.id, job);
    void job.then((el) => {
      if (!el && elementCache.get(img.id) === job) elementCache.delete(img.id);
    });
    if (elementCache.size > MAX_ELEMENTS) elementCache.delete(elementCache.keys().next().value!);
  }
  return p;
}

/** Uploads a user-provided image and returns its reference (not yet attached to anything). */
export async function uploadImage(file: File, note: string): Promise<ImageRef> {
  const ref: ImageRef = { id: uid(), createdAt: Date.now(), prompt: t('lib.fal.uploaded'), note };
  await request(`/api/images/${ref.id}`, { method: 'PUT', headers: { 'Content-Type': file.type || 'image/png' }, body: file });
  return ref;
}

// ---------------------------------------------------------------- generation & backup

export const generateOnServer = (req: GenerateRequest) =>
  request<GenerateResponse>('/api/generate', json('POST', { ...req, clientId: CLIENT_ID }));

export function downloadBackup(): void {
  const a = document.createElement('a');
  a.href = '/api/backup';
  a.click();
}

export const importBackupFile = (file: File) =>
  request<{ revision: number }>(`/api/backup?clientId=${encodeURIComponent(CLIENT_ID)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/zip' },
    body: file,
  });
