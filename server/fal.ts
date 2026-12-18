import { createFalClient, type FalClient } from '@fal-ai/client';
import type { GenerationSettings, ImageRef } from '../src/types.ts';
import { uid } from '../src/types.ts';
import { estimateImageCost, estimateSketchCost } from '../src/lib/cost.ts';
import type { ImageJob } from '../src/lib/imageJobs.ts';
import { HttpError } from './errors.ts';
import { getSecret, putImageFile, readImageFile, sniffImageType } from './storage.ts';

let cached: { key: string; client: FalClient } | undefined;

async function fal(): Promise<FalClient> {
  const key = await getSecret('falKey');
  if (!key) throw new HttpError(400, 'No fal.ai API key: enter one in the settings or set FAL_KEY for the server.');
  if (cached?.key !== key) cached = { key, client: createFalClient({ credentials: key }) };
  return cached.client;
}

/** Image ID → fal storage URL (uploads are reused while the server runs). */
const uploads = new Map<string, string>();

async function referenceUrl(img: ImageRef): Promise<string> {
  const hit = uploads.get(img.id);
  if (hit) return hit;
  const bytes = await readImageFile(img.id);
  if (!bytes) {
    if (img.remoteUrl) return img.remoteUrl;
    throw new HttpError(404, `Reference image ${img.id} not found.`);
  }
  const url = await (await fal()).storage.upload(new Blob([new Uint8Array(bytes)], { type: sniffImageType(bytes) }));
  uploads.set(img.id, url);
  return url;
}

/** Runs an image job on fal and stores the results in the image store. */
export async function runImageJob(job: ImageJob, numImages: number, settings: GenerationSettings): Promise<{ images: ImageRef[]; cost: number }> {
  const client = await fal();
  const refUrls: string[] = [];
  for (const r of job.references.slice(0, 14)) refUrls.push(await referenceUrl(r));

  const endpoint = refUrls.length ? settings.editModel : settings.textToImageModel;
  const input: Record<string, unknown> = {
    prompt: job.prompt,
    num_images: Math.max(1, Math.min(4, numImages)),
    aspect_ratio: job.aspectRatio,
    output_format: 'png',
    resolution: settings.resolution,
    safety_tolerance: settings.safetyTolerance,
  };
  if (refUrls.length) input.image_urls = refUrls;

  const result = await client.subscribe(endpoint, { input, logs: false });
  const data = result.data as { images?: { url: string }[] };
  const images: ImageRef[] = [];
  for (const im of data.images ?? []) {
    const ref: ImageRef = { id: uid(), createdAt: Date.now(), prompt: job.prompt, note: job.note };
    try {
      const res = await fetch(im.url);
      if (!res.ok) throw new Error(String(res.status));
      await putImageFile(ref.id, new Uint8Array(await res.arrayBuffer()));
    } catch {
      ref.remoteUrl = im.url;
    }
    uploads.set(ref.id, im.url);
    images.push(ref);
  }
  if (!images.length) throw new HttpError(422, 'The model returned no image (possibly blocked by the safety filter).');
  return { images, cost: estimateImageCost(settings, images.length) };
}

/** Runs a layout sketch on the cheap text-to-image model (FLUX-style `image_size` input) and stores it. */
export async function runSketchJob(job: ImageJob, settings: GenerationSettings): Promise<{ image: ImageRef; cost: number }> {
  if (!job.sketch) throw new HttpError(400, 'Not a sketch job.');
  const client = await fal();
  const result = await client.subscribe(settings.sketchModel, {
    input: { prompt: job.prompt, image_size: job.sketch, num_images: 1, output_format: 'jpeg', enable_safety_checker: true },
    logs: false,
  });
  const data = result.data as { images?: { url: string }[] };
  const url = data.images?.[0]?.url;
  if (!url) throw new HttpError(422, 'The sketch model returned no image.');
  const image: ImageRef = { id: uid(), createdAt: Date.now(), prompt: job.prompt, note: job.note };
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    await putImageFile(image.id, new Uint8Array(await res.arrayBuffer()));
  } catch {
    image.remoteUrl = url;
  }
  uploads.set(image.id, url);
  return { image, cost: estimateSketchCost(settings, 1) };
}

/** Text via fal `openrouter/router`. */
export async function runFalText(
  settings: GenerationSettings,
  system: string,
  prompt: string,
  opts: { temperature?: number; maxTokens?: number },
): Promise<{ text: string; cost: number }> {
  const result = await (await fal()).subscribe('openrouter/router', {
    input: {
      model: settings.llmModel,
      system_prompt: system,
      prompt,
      temperature: opts.temperature ?? 0.8,
      max_tokens: opts.maxTokens ?? 12000,
    },
  });
  const data = result.data as { output: string; error?: string; usage?: { cost?: number } };
  if (data.error) throw new HttpError(502, data.error);
  return { text: data.output ?? '', cost: data.usage?.cost ?? 0 };
}
