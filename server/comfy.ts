/**
 * Local image generation with ComfyUI and FLUX 3 Klein (free, no API key). The graph follows the
 * FLUX 3 Klein template shipped with ComfyUI 0.42: reference images go in through ReferenceMultiLatent
 * and the prompt names them <ref_image_0>, <ref_image_1>, … (see kleinPanelPrompt / kleinRefTags).
 */
import { createHash, randomInt } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import type { GenerationSettings, ImageRef } from '../src/types.ts';
import type { ComfyStatus } from '../src/lib/llmTypes.ts';
import { uid } from '../src/types.ts';
import { megapixelSize, type ImageJob } from '../src/lib/imageJobs.ts';
import { HttpError } from './errors.ts';
import { putImageFile, readImageFile } from './storage.ts';

type Link = [string, number];
type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;

/** Klein takes few references well; the rest (style refs come last) is dropped. */
const MAX_REFS = 6;
const TIMEOUT_MS = 10 * 60_000;

export function comfyUrl(settings: GenerationSettings): string {
  return (settings.comfyUrl.trim() || process.env.COMFY_URL || 'http://127.0.0.1:8188').replace(/\/+$/, '');
}

function buildGraph(s: GenerationSettings, prompt: string, size: { width: number; height: number }, seed: number, refs: string[]): Graph {
  const graph: Graph = {
    unet: { class_type: 'UNETLoader', inputs: { unet_name: s.comfyUnet, weight_dtype: 'default' } },
    clip: { class_type: 'CLIPLoader', inputs: { clip_name: s.comfyClip, type: 'flux3', device: 'default' } },
    vae: { class_type: 'VAELoader', inputs: { vae_name: s.comfyVae } },
    positive: { class_type: 'CLIPTextEncode', inputs: { clip: ['clip', 0], text: prompt } },
    // Distilled model at CFG 1: the negative prompt has no effect, so it stays empty.
    negative: refs.length
      ? { class_type: 'ConditioningZeroOut', inputs: { conditioning: ['positive', 0] } }
      : { class_type: 'CLIPTextEncode', inputs: { clip: ['clip', 0], text: '' } },
    latent: { class_type: 'EmptyFlux2LatentImage', inputs: { ...size, batch_size: 1 } },
  };
  let conditioning: { positive: Link; negative: Link } = { positive: ['positive', 0], negative: ['negative', 0] };
  if (refs.length) {
    const images: Record<string, Link> = {};
    refs.forEach((image, i) => {
      graph[`ref${i}`] = { class_type: 'LoadImage', inputs: { image } };
      images[`images.image${i}`] = [`ref${i}`, 0];
    });
    graph.references = {
      class_type: 'ReferenceMultiLatent',
      inputs: { ...conditioning, vae: ['vae', 0], resolution: 'keep resolution', ...images },
    };
    conditioning = { positive: ['references', 0], negative: ['references', 1] };
  }
  graph.sampler = {
    class_type: 'KSampler',
    inputs: {
      model: ['unet', 0],
      ...conditioning,
      latent_image: ['latent', 0],
      seed,
      steps: Math.max(1, Math.round(s.comfySteps)),
      cfg: 1,
      sampler_name: 'euler',
      scheduler: 'simple',
      denoise: 1,
    },
  };
  graph.decode = { class_type: 'VAEDecode', inputs: { samples: ['sampler', 0], vae: ['vae', 0] } };
  graph.save = { class_type: 'SaveImage', inputs: { images: ['decode', 0], filename_prefix: 'manga-studio/img' } };
  return graph;
}

async function comfyJson(base: string, path: string, init?: RequestInit): Promise<unknown> {
  const res = await fetch(base + path, init).catch((cause: unknown) => {
    throw new HttpError(502, `ComfyUI is not reachable at ${base} (${cause instanceof Error ? cause.message : String(cause)}).`);
  });
  if (!res.ok) throw new HttpError(502, `ComfyUI ${path}: ${res.status} ${(await res.text()).slice(0, 600)}`);
  return res.json();
}

/** Uploads a reference into ComfyUI's input folder, named by content so it is stored only once. */
async function uploadRef(base: string, img: ImageRef): Promise<string> {
  let bytes: Uint8Array | null = await readImageFile(img.id);
  if (!bytes && img.remoteUrl) {
    const res = await fetch(img.remoteUrl);
    if (res.ok) bytes = new Uint8Array(await res.arrayBuffer());
  }
  if (!bytes) throw new HttpError(404, `Reference image ${img.id} not found.`);
  const name = `${createHash('sha1').update(bytes).digest('hex')}.png`;
  const form = new FormData();
  form.set('image', new Blob([new Uint8Array(bytes)]), name);
  form.set('subfolder', 'manga-studio');
  form.set('overwrite', 'true');
  await comfyJson(base, '/upload/image', { method: 'POST', body: form });
  return `manga-studio/${name}`;
}

interface HistoryEntry {
  status?: { status_str?: string; messages?: [string, Record<string, unknown>][] };
  outputs?: Record<string, { images?: { filename: string; subfolder: string; type: string }[] }>;
}

/** Queues one graph and waits for its image. */
async function runGraph(base: string, graph: Graph): Promise<Uint8Array> {
  const { prompt_id } = (await comfyJson(base, '/prompt', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ prompt: graph }),
  })) as { prompt_id: string };
  const started = Date.now();
  for (;;) {
    if (Date.now() - started > TIMEOUT_MS) throw new HttpError(504, 'ComfyUI did not finish the image within 10 minutes.');
    const entry = ((await comfyJson(base, `/history/${prompt_id}`)) as Record<string, HistoryEntry>)[prompt_id];
    if (entry?.status?.status_str === 'error') {
      const detail = entry.status.messages?.find(([type]) => type === 'execution_error')?.[1];
      throw new HttpError(502, `ComfyUI: ${String(detail?.exception_message ?? 'execution failed')}`);
    }
    const image = entry?.outputs?.save?.images?.[0];
    if (image) {
      const res = await fetch(`${base}/view?${new URLSearchParams(image)}`);
      if (!res.ok) throw new HttpError(502, `ComfyUI returned ${res.status} for the finished image.`);
      return new Uint8Array(await res.arrayBuffer());
    }
    await sleep(500);
  }
}

async function store(png: Uint8Array, job: ImageJob, seed: number): Promise<ImageRef> {
  const ref: ImageRef = { id: uid(), createdAt: Date.now(), prompt: job.prompt, note: `${job.note} · FLUX 3 Klein (local, seed ${seed})` };
  await putImageFile(ref.id, png);
  return ref;
}

/** Runs an image job on the local ComfyUI; one queued run per image, each with its own seed. */
export async function runComfyImageJob(job: ImageJob, numImages: number, settings: GenerationSettings): Promise<{ images: ImageRef[]; cost: number }> {
  const base = comfyUrl(settings);
  const refs: string[] = [];
  for (const r of job.references.slice(0, MAX_REFS)) refs.push(await uploadRef(base, r));
  const size = megapixelSize(job.aspectRatio);
  const images: ImageRef[] = [];
  for (let i = 0; i < Math.max(1, Math.min(4, numImages)); i++) {
    const seed = randomInt(1, 2 ** 31);
    images.push(await store(await runGraph(base, buildGraph(settings, job.prompt, size, seed, refs)), job, seed));
  }
  return { images, cost: 0 };
}

/** Layout sketch on the local model (no references, the sketch job's own pixel size). */
export async function runComfySketchJob(job: ImageJob, settings: GenerationSettings): Promise<{ image: ImageRef; cost: number }> {
  if (!job.sketch) throw new HttpError(400, 'Not a sketch job.');
  const seed = randomInt(1, 2 ** 31);
  const png = await runGraph(comfyUrl(settings), buildGraph(settings, job.prompt, job.sketch, seed, []));
  return { image: await store(png, job, seed), cost: 0 };
}


/** Connection and model check for the settings page. */
export async function comfyStatus(settings: GenerationSettings): Promise<ComfyStatus> {
  const url = comfyUrl(settings);
  try {
    const stats = (await comfyJson(url, '/system_stats')) as { devices?: { name?: string }[] };
    const wanted: [string, string][] = [
      ['diffusion_models', settings.comfyUnet],
      ['text_encoders', settings.comfyClip],
      ['vae', settings.comfyVae],
    ];
    const missing: string[] = [];
    for (const [folder, file] of wanted) {
      const installed = (await comfyJson(url, `/models/${folder}`)) as string[];
      if (!installed.includes(file)) missing.push(`${folder}/${file}`);
    }
    return { url, reachable: true, missing, gpu: stats.devices?.[0]?.name };
  } catch (e) {
    return { url, reachable: false, missing: [], error: e instanceof Error ? e.message : String(e) };
  }
}
