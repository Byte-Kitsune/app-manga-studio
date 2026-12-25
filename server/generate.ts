/**
 * Image generation shared by the app (`POST /api/generate`) and the MCP tools.
 * The project is read at the start and the results are attached to the *latest* project at the end,
 * so edits made during the (long) model call are not lost.
 */
import type { GenerateRequest, GenerateResponse, GenerateTarget } from '../src/lib/llmTypes.ts';
import { attachImages, attachSketch, buildImageJob, buildSketchJob } from '../src/lib/imageJobs.ts';
import { LOCALES, setLocale, type Locale } from '../src/i18n/index.ts';
import { HttpError } from './errors.ts';
import { runComfyImageJob, runComfySketchJob } from './comfy.ts';
import { runImageJob, runSketchJob } from './fal.ts';
import { getSettings, mutateProject, requireProject } from './storage.ts';

function pickTarget(req: GenerateRequest): GenerateTarget {
  switch (req.kind) {
    case 'character':
      return { kind: 'character', characterId: req.characterId, variantId: req.variantId || undefined };
    case 'world':
      return { kind: 'world', worldId: req.worldId, variantId: req.variantId || undefined };
    case 'panel':
      return { kind: 'panel', chapterId: req.chapterId, panelId: req.panelId };
    default:
      throw new HttpError(400, 'Unknown generation target.');
  }
}

export async function generateImages(req: GenerateRequest, source: string): Promise<GenerateResponse> {
  if (req.sketch) return generateSketch(req, source);
  const target = pickTarget(req);
  const project = await requireProject();
  // Notes and cost labels are user-facing; build them in the caller's UI language.
  setLocale(req.locale && req.locale in LOCALES ? (req.locale as Locale) : 'en');
  const settings = await getSettings();
  const local = (req.backend ?? settings.imageBackend) === 'comfyui';
  let job;
  try {
    job = buildImageJob(project, target, req.refineInstruction?.trim() || undefined, local ? 'klein' : 'nano');
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : String(e));
  }

  const { images, cost } = await (local ? runComfyImageJob : runImageJob)(job, req.numImages ?? 1, settings);

  const { revision, result: attached } = await mutateProject((d) => {
    const ok = attachImages(d, target, images);
    if (ok && cost) d.costs.push({ at: Date.now(), kind: 'image', usd: cost, label: job.costLabel });
    return ok;
  }, source);
  if (!attached) throw new HttpError(409, 'The target was deleted while the image was being generated.');
  return { images, cost, revision };
}

/** Cheap layout sketch for one panel; stored as `panel.sketch`, not as one of its images. */
async function generateSketch(req: GenerateRequest, source: string): Promise<GenerateResponse> {
  if (req.kind !== 'panel') throw new HttpError(400, 'Sketches exist only for panels.');
  const project = await requireProject();
  setLocale(req.locale && req.locale in LOCALES ? (req.locale as Locale) : 'en');
  let job;
  try {
    job = buildSketchJob(project, req.chapterId, req.panelId);
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : String(e));
  }
  const settings = await getSettings();
  const local = (req.backend ?? settings.imageBackend) === 'comfyui';
  const { image, cost } = await (local ? runComfySketchJob : runSketchJob)(job, settings);
  const { revision, result: attached } = await mutateProject((d) => {
    const ok = attachSketch(d, req.chapterId, req.panelId, image);
    if (ok && cost) d.costs.push({ at: Date.now(), kind: 'image', usd: cost, label: job.costLabel });
    return ok;
  }, source);
  if (!attached) throw new HttpError(409, 'The panel was deleted while the sketch was being made.');
  return { images: [image], cost, revision };
}
