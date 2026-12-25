/**
 * Image generation shared by the app (`POST /api/generate`) and the MCP tools.
 * The project is read at the start and the results are attached to the *latest* project at the end,
 * so edits made during the (long) model call are not lost.
 */
import type { GenerationSettings, Project } from '../src/types.ts';
import type { GenerateRequest, GenerateResponse, GenerateTarget } from '../src/lib/llmTypes.ts';
import { attachImages, attachSketch, buildImageJob, buildSketchJob } from '../src/lib/imageJobs.ts';
import { LOCALES, setLocale, t, type Locale } from '../src/i18n/index.ts';
import { HttpError } from './errors.ts';
import { runComfyImageJob, runComfySketchJob } from './comfy.ts';
import { runImageJob, runSketchJob } from './fal.ts';
import { prepareInput, type PreparedInput } from './promptWriter.ts';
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

async function prepare(project: Project, req: GenerateRequest, settings: GenerationSettings): Promise<PreparedInput> {
  const refine = req.refineInstruction?.trim() || undefined;
  if (!(req.rewrite ?? settings.promptRewrite)) return { project, refine, cost: 0 };
  return prepareInput(project, req, refine);
}

function warningOf(input: PreparedInput): string | undefined {
  return input.error ? t('lib.panelGen.rewriteFailed', { error: input.error }) : undefined;
}

/** Books what an image and the rewrite of its texts cost. */
function bookCosts(d: Project, label: string, imageCost: number, input: PreparedInput) {
  if (imageCost) d.costs.push({ at: Date.now(), kind: 'image', usd: imageCost, label });
  if (input.cost) d.costs.push({ at: Date.now(), kind: 'text', usd: input.cost, label: t('lib.panelGen.rewriteCost') });
}

export async function generateImages(req: GenerateRequest, source: string): Promise<GenerateResponse> {
  if (req.sketch) return generateSketch(req, source);
  const target = pickTarget(req);
  const project = await requireProject();
  // Notes and cost labels are user-facing; build them in the caller's UI language.
  setLocale(req.locale && req.locale in LOCALES ? (req.locale as Locale) : 'en');
  const settings = await getSettings();
  const local = (req.backend ?? settings.imageBackend) === 'comfyui';
  const input = await prepare(project, req, settings);
  let job;
  try {
    job = buildImageJob(input.project, target, input.refine, local ? 'klein' : 'nano', req.refineInstruction?.trim());
    if (input.error) job.note += ` · ${t('lib.panelGen.notRewritten')}`;
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : String(e));
  }

  const { images, cost } = await (local ? runComfyImageJob : runImageJob)(job, req.numImages ?? 1, settings);

  const { revision, result: attached } = await mutateProject((d) => {
    const ok = attachImages(d, target, images);
    if (ok) bookCosts(d, job.costLabel, cost, input);
    return ok;
  }, source);
  if (!attached) throw new HttpError(409, 'The target was deleted while the image was being generated.');
  return { images, cost: cost + input.cost, revision, warning: warningOf(input) };
}

/** Cheap layout sketch for one panel; stored as `panel.sketch`, not as one of its images. */
async function generateSketch(req: GenerateRequest, source: string): Promise<GenerateResponse> {
  if (req.kind !== 'panel') throw new HttpError(400, 'Sketches exist only for panels.');
  const project = await requireProject();
  setLocale(req.locale && req.locale in LOCALES ? (req.locale as Locale) : 'en');
  const settings = await getSettings();
  const input = await prepare(project, req, settings);
  let job;
  try {
    job = buildSketchJob(input.project, req.chapterId, req.panelId);
    if (input.error) job.note += ` · ${t('lib.panelGen.notRewritten')}`;
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : String(e));
  }
  const local = (req.backend ?? settings.imageBackend) === 'comfyui';
  const { image, cost } = await (local ? runComfySketchJob : runSketchJob)(job, settings);
  const { revision, result: attached } = await mutateProject((d) => {
    const ok = attachSketch(d, req.chapterId, req.panelId, image);
    if (ok) bookCosts(d, job.costLabel, cost, input);
    return ok;
  }, source);
  if (!attached) throw new HttpError(409, 'The panel was deleted while the sketch was being made.');
  return { images: [image], cost: cost + input.cost, revision, warning: warningOf(input) };
}
