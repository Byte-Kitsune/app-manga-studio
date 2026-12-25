/**
 * Turns what the user typed (any language, often a complaint like "the bottle is held wrong") into concrete English
 * picture descriptions before an image job is built. Works on a copy of the project; the user's own texts stay as they are.
 */
import type { GenerateRequest } from '../src/lib/llmTypes.ts';
import type { ImageRef, Project } from '../src/types.ts';
import { findPanel } from '../src/lib/imageJobs.ts';
import { parseJson } from '../src/lib/parseJson.ts';
import { characterLook, worldLook } from '../src/lib/projectOps.ts';
import {
  characterRewritePrompt,
  panelRewritePrompt,
  PROMPT_WRITER_SYSTEM,
  refineRewritePrompt,
  worldRewritePrompt,
} from '../src/lib/prompts.ts';
import { runLlm } from './llm.ts';
import { readImageFile, sniffImageType } from './storage.ts';

/** Larger images are left out; the instruction and the panel description still go to the model. */
const MAX_IMAGE_BYTES = 3_500_000;
const CACHE_SIZE = 300;

export interface PreparedInput {
  /** Copy of the project with the rewritten texts, only for building the image prompt. */
  project: Project;
  refine?: string;
  cost: number;
  /** Reason why the rewrite failed; the original text is used then. */
  error?: string;
}

/** Answers by question, so "generate again" with an unchanged text neither waits nor varies. */
const cache = new Map<string, Record<string, string>>();

/** Asks for the rewritten texts; an empty object means the author's text is already fine. */
async function ask(prompt: string, keys: string[], image?: ImageRef): Promise<{ fields: Record<string, string>; cost: number }> {
  const key = `${image?.id ?? ''}\n${prompt}`;
  const known = cache.get(key);
  if (known) return { fields: known, cost: 0 };
  const bytes = image ? await readImageFile(image.id) : null;
  const usable = bytes && bytes.length <= MAX_IMAGE_BYTES ? bytes : null;
  const { text, cost } = await runLlm({
    system: PROMPT_WRITER_SYSTEM,
    prompt,
    maxTokens: 8000,
    image: usable ? { mediaType: sniffImageType(usable), data: Buffer.from(usable).toString('base64') } : undefined,
  });
  const raw = parseJson<Record<string, unknown>>(text);
  const fields: Record<string, string> = {};
  for (const k of raw.unchanged === true ? [] : keys) {
    const v = raw[k];
    if (typeof v !== 'string' || !v.trim()) throw new Error(`The answer has no "${k}".`);
    fields[k] = v.trim();
  }
  cache.set(key, fields);
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
  return { fields, cost };
}

async function rewrite(d: Project, req: GenerateRequest, refine: string | undefined): Promise<{ refine?: string; cost: number }> {
  if (refine) {
    let current: ImageRef | null | undefined;
    let context = '';
    if (req.kind === 'panel') {
      const panel = findPanel(d, req.chapterId, req.panelId)?.panel;
      current = panel?.images.find((i) => i.id === panel.selectedImageId);
      if (panel) context = panelRewritePrompt(d, panel);
    } else if (req.kind === 'character') {
      const c = d.characters.find((x) => x.id === req.characterId);
      if (c) {
        const look = characterLook(c, req.variantId);
        current = look.image;
        context = characterRewritePrompt(look);
      }
    }
    if (!current) return { refine, cost: 0 }; // buildImageJob reports what is missing
    const r = await ask(refineRewritePrompt(refine, context), ['instruction'], current);
    // The refine prompt adds its own full stop.
    return { refine: (r.fields.instruction ?? refine).replace(/\.+$/, ''), cost: r.cost };
  }

  if (req.kind === 'panel') {
    const panel = findPanel(d, req.chapterId, req.panelId)?.panel;
    if (!panel || panel.fill || !panel.description.trim()) return { cost: 0 };
    const r = await ask(panelRewritePrompt(d, panel), ['description']);
    panel.description = r.fields.description ?? panel.description;
    return { cost: r.cost };
  }
  if (req.kind === 'character') {
    const c = d.characters.find((x) => x.id === req.characterId);
    const look = c && characterLook(c, req.variantId);
    if (!c || !look?.appearance.trim()) return { cost: 0 };
    const keys = look.outfit.trim() ? ['appearance', 'outfit'] : ['appearance'];
    const r = await ask(characterRewritePrompt(look), keys);
    Object.assign(look.variant ?? c, r.fields);
    return { cost: r.cost };
  }
  const w = d.world.find((x) => x.id === req.worldId);
  const look = w && worldLook(w, req.variantId);
  if (!w || !look?.visual.trim()) return { cost: 0 };
  const r = await ask(worldRewritePrompt(w, look), ['visual']);
  const visual = r.fields.visual ?? look.visual;
  if (look.variant) look.variant.appearance = visual;
  else w.visual = visual;
  return { cost: r.cost };
}

/** Never blocks an image: if the story AI is not available, the original text is used and the image note says so. */
export async function prepareInput(project: Project, req: GenerateRequest, refine: string | undefined): Promise<PreparedInput> {
  const copy = structuredClone(project);
  try {
    const r = await rewrite(copy, req, refine);
    return { project: copy, refine: r.refine, cost: r.cost };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.warn(`Prompt rewrite failed, using the original text: ${error}`);
    return { project, refine, cost: 0, error };
  }
}
