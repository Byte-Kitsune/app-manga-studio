/**
 * Builds image generation jobs (prompt + reference images + aspect ratio) for characters, world
 * entries and panels. Pure functions – the server executes the jobs (see server/generate.ts).
 */
import type { Chapter, ImageRef, Panel, Project } from '../types';
import { nearestAspect, panelRects, resolveLayout } from './layouts';
import { stripOf } from './strip';
import {
  characterSheetPrompt,
  kleinPanelPrompt,
  kleinSheetPrompt,
  kleinWorldPrompt,
  kleinRefTags,
  panelPrompt,
  panelSketchPrompt,
  panelRefinePrompt,
  sheetRefinePrompt,
  styleRefImages,
  WIDE_SHOTS,
  worldImagePrompt,
  type PanelRefs,
  type PromptFlavor,
  type StyleRefs,
} from './prompts';
import { characterLook, worldLook } from './projectOps';
import { t } from '../i18n';
import type { GenerateTarget } from './llmTypes';

export interface ImageJob {
  prompt: string;
  /** Sent as `image_urls`; with references the edit model is used. Max. 14. */
  references: ImageRef[];
  aspectRatio: string;
  /** Stored on the resulting images. */
  note: string;
  /** Label for the cost entry. */
  costLabel: string;
  /** Layout sketch job: runs on the cheap sketch model with an explicit pixel size. */
  sketch?: { width: number; height: number };
}

export function findPanel(p: Project, chapterId: string, panelId: string) {
  const ch = p.chapters.find((c) => c.id === chapterId);
  if (!ch) return null;
  for (let i = 0; i < ch.pages.length; i++) {
    const j = ch.pages[i].panels.findIndex((pn) => pn.id === panelId);
    if (j >= 0) return { ch, page: ch.pages[i], pageIndex: i, panelIndex: j, panel: ch.pages[i].panels[j] };
  }
  return null;
}

function previousPanelImage(p: Project, ch: Chapter, pageIndex: number, panelIndex: number): ImageRef | null {
  let prev: Panel | undefined;
  if (panelIndex > 0) prev = ch.pages[pageIndex].panels[panelIndex - 1];
  else if (pageIndex > 0) {
    const pp = ch.pages[pageIndex - 1].panels;
    prev = pp[pp.length - 1];
  }
  if (!prev) return null;
  // Only within the same scene: a panel from another place drags its background along.
  const here = ch.pages[pageIndex].panels[panelIndex];
  // A world entry counts together with the entry it lies in (e.g. the press and its factory hall).
  const places = (ids: string[]) => new Set(ids.flatMap((id) => [id, p.world.find((w) => w.id === id)?.parentId ?? id]));
  const a = places(prev.worldIds);
  const sameScene = a.size === 0 || here.worldIds.length === 0 || [...places(here.worldIds)].some((id) => a.has(id));
  return sameScene ? (prev.images.find((i) => i.id === prev.selectedImageId) ?? null) : null;
}

/** Max. references per job (model limit is 14; keep room for continuity and style). */
const MAX_REFS = 12;

/** `withStyle` false for edits: the image being edited already sets the style. */
function collectRefs(p: Project, panel: Panel, startIndex: number, continuity: ImageRef | null, withStyle = true) {
  const refs: ImageRef[] = [];
  const info: PanelRefs = { characters: [], world: [], continuityIndex: null, style: null, bubbleArea: null };
  const variants = panel.variantIds ?? {};
  for (const cid of panel.characterIds.slice(0, 4)) {
    const c = p.characters.find((x) => x.id === cid);
    if (!c) continue;
    const look = characterLook(c, variants[cid]);
    if (look.image) {
      refs.push(look.image);
      info.characters.push({ c, look, refIndex: startIndex + refs.length });
    } else info.characters.push({ c, look, refIndex: null });
  }
  for (const wid of panel.worldIds.slice(0, 3)) {
    const w = p.world.find((x) => x.id === wid);
    if (!w) continue;
    const look = worldLook(w, variants[wid]);
    // A location image makes the model draw the whole place; close shots only get its description.
    const showPlace = w.kind !== 'location' || WIDE_SHOTS.includes(panel.shot);
    if (look.image && showPlace && refs.length < MAX_REFS - 3) {
      refs.push(look.image);
      info.world.push({ w, look, refIndex: startIndex + refs.length });
    } else info.world.push({ w, look, refIndex: null });
  }
  if (continuity) {
    refs.push(continuity);
    info.continuityIndex = startIndex + refs.length;
  }
  if (withStyle) info.style = appendStyle(p, refs, startIndex);
  return { refs, info };
}

/** Appends the project's style references and returns their numbers for the prompt. */
function appendStyle(p: Project, refs: ImageRef[], startIndex: number): StyleRefs | null {
  const style = styleRefImages(p).slice(0, Math.max(0, MAX_REFS + 2 - refs.length));
  if (!style.length) return null;
  const from = startIndex + refs.length + 1;
  refs.push(...style);
  return { from, count: style.length };
}

/**
 * Where bubbles will cover the picture, so the model keeps that area calm (null = no hint).
 * Webtoons get no hint: bubbles sit in the gaps or over the art, and the hint made the model
 * leave empty white bands. Narration boxes are small and never need room.
 */
function bubbleArea(p: Project, panel: Panel): string | null {
  if (p.story.format === 'webtoon') return null;
  const shown = panel.dialogue.filter((d) => d.kind !== 'narration' && (d.text.trim() || d.kind === 'system'));
  if (!shown.length) return null;
  return shown.some((d) => d.kind === 'system') ? 'middle' : 'upper part';
}

/** Panel aspect ratio from the page layout (identical for both reading directions). */
function panelAspect(p: Project, ch: Chapter, pageIndex: number, panelIndex: number): string {
  const page = ch.pages[pageIndex];
  // Webtoon: the panel's own shape.
  if (p.story.format === 'webtoon') return stripOf(page.panels[panelIndex]).aspect;
  const layout = resolveLayout(page.layoutId, page.panels.length);
  const r = panelRects(layout, 'rtl')[panelIndex];
  return r ? nearestAspect(r.w, r.h) : '1:1';
}

function panelJob(p: Project, chapterId: string, panelId: string, refine: string | undefined, flavor: PromptFlavor, shownRefine = refine): ImageJob {
  const found = findPanel(p, chapterId, panelId);
  if (!found) throw new Error(t('lib.panelGen.panelNotFound'));
  const { ch, pageIndex, panelIndex, panel } = found;
  const aspectRatio = panelAspect(p, ch, pageIndex, panelIndex);

  if (refine) {
    const current = panel.images.find((i) => i.id === panel.selectedImageId);
    if (!current) throw new Error(t('lib.panelGen.noSelectedImage'));
    const { refs, info } = collectRefs(p, panel, 1, null, false);
    return {
      prompt: panelRefinePrompt(p, refine, info),
      references: [current, ...refs],
      aspectRatio,
      note: t('lib.panelGen.refinedNote', { instruction: shownRefine! }),
      costLabel: t('chapter.inspector.refineCost'),
    };
  }

  if (panel.fill) throw new Error(t('lib.panelGen.fillPanel'));
  if (!panel.description.trim()) throw new Error(t('lib.panelGen.noDescription'));
  const continuity = panel.useContinuity ? previousPanelImage(p, ch, pageIndex, panelIndex) : null;
  const { refs, info } = collectRefs(p, panel, 0, continuity);
  info.bubbleArea = bubbleArea(p, panel);
  return {
    prompt: flavor === 'klein' ? kleinPanelPrompt(p, panel, info) : panelPrompt(p, panel, info),
    references: refs,
    aspectRatio,
    note: t('lib.panelGen.panelNote', { page: pageIndex + 1, panel: panelIndex + 1 }),
    costLabel: t('chapter.inspector.generateCost'),
  };
}

function characterJob(p: Project, characterId: string, variantId: string | undefined, refine: string | undefined, flavor: PromptFlavor, shownRefine = refine): ImageJob {
  const c = p.characters.find((x) => x.id === characterId);
  if (!c) throw new Error(t('lib.panelGen.characterNotFound'));
  const v = variantId ? c.variants.find((x) => x.id === variantId) : undefined;
  if (variantId && !v) throw new Error(t('lib.panelGen.variantNotFound'));
  const look = characterLook(c, variantId);
  const label = look.name;
  if (refine) {
    const canonical = v ? v.images.find((i) => i.id === v.canonicalImageId) : c.sheets.find((s) => s.id === c.canonicalSheetId);
    if (!canonical) throw new Error(t('characters.refine.noCanonical'));
    // No style references: the sheet itself sets the style, and another sheet in the same layout
    // tempts the model to copy its heads.
    return {
      prompt: sheetRefinePrompt(p, refine),
      references: [canonical],
      aspectRatio: '16:9',
      note: t('characters.notes.refined', { instruction: shownRefine! }),
      costLabel: t('characters.refine.cost', { name: label }),
    };
  }
  if (!look.appearance.trim()) throw new Error(t('characters.sheet.needAppearance'));
  // A variant is drawn from the base sheet so the character stays recognisable.
  const base = v ? c.sheets.find((s) => s.id === c.canonicalSheetId) : undefined;
  const refs: ImageRef[] = base ? [base] : [];
  const style = flavor === 'klein' ? null : appendStyle(p, refs, 0);
  return {
    prompt: flavor === 'klein' ? kleinSheetPrompt(p, c, look, base ? 1 : null) : characterSheetPrompt(p, c, look, base ? 1 : null, style),
    references: refs,
    aspectRatio: '16:9',
    note: v ? t('characters.notes.newVariantSheet', { variant: v.name }) : t('characters.notes.newSheet'),
    costLabel: t('characters.sheet.cost', { name: label }),
  };
}

function worldJob(p: Project, worldId: string, variantId: string | undefined, flavor: PromptFlavor): ImageJob {
  const w = p.world.find((x) => x.id === worldId);
  if (!w) throw new Error(t('lib.panelGen.worldNotFound'));
  const v = variantId ? w.variants.find((x) => x.id === variantId) : undefined;
  if (variantId && !v) throw new Error(t('lib.panelGen.variantNotFound'));
  const look = worldLook(w, variantId);
  // A variant (e.g. a potion grade) is drawn from the base image so the design stays the same.
  const base = v ? w.images.find((i) => i.id === w.canonicalImageId) : undefined;
  const refs: ImageRef[] = base ? [base] : [];
  // Klein: style references would pull figures from their panels into the empty place.
  const style = flavor === 'klein' ? null : appendStyle(p, refs, 0);
  return {
    prompt: flavor === 'klein' ? kleinWorldPrompt(p, w, look, base ? 1 : null) : worldImagePrompt(p, w, look, base ? 1 : null, style),
    references: refs,
    aspectRatio: w.kind === 'location' ? '16:9' : '4:3',
    note: v ? t('world.image.variantNote', { variant: v.name }) : t('world.image.note'),
    costLabel: t('world.image.cost', { name: look.name }),
  };
}

/** Pixel size for a layout sketch: long side 1024, multiples of 16 (stays under one megapixel). */
function sketchSize(aspect: string): { width: number; height: number } {
  const [w, h] = aspect.split(':').map(Number);
  const ratio = w && h ? w / h : 4 / 3;
  const snap = (v: number) => Math.max(256, Math.round(v / 16) * 16);
  return ratio >= 1 ? { width: 1024, height: snap(1024 / ratio) } : { width: snap(1024 * ratio), height: 1024 };
}

/** Cheap rough pencil sketch of a panel's composition (no references). */
export function buildSketchJob(p: Project, chapterId: string, panelId: string): ImageJob {
  const found = findPanel(p, chapterId, panelId);
  if (!found) throw new Error(t('lib.panelGen.panelNotFound'));
  const { ch, pageIndex, panelIndex, panel } = found;
  if (panel.fill) throw new Error(t('lib.panelGen.fillPanel'));
  if (!panel.description.trim()) throw new Error(t('lib.panelGen.noDescription'));
  const aspectRatio = panelAspect(p, ch, pageIndex, panelIndex);
  return {
    prompt: panelSketchPrompt(p, panel),
    references: [],
    aspectRatio,
    note: t('lib.panelGen.sketchNote', { page: pageIndex + 1, panel: panelIndex + 1 }),
    costLabel: t('chapter.inspector.sketchCost'),
    sketch: sketchSize(aspectRatio),
  };
}

/** Stores a fresh layout sketch on its panel (replacing the previous one). */
export function attachSketch(d: Project, chapterId: string, panelId: string, image: ImageRef): boolean {
  const f = findPanel(d, chapterId, panelId);
  if (!f) return false;
  f.panel.sketch = image;
  f.panel.sketchStale = false;
  return true;
}

/**
 * `flavor` 'klein': prompt for FLUX 3 Klein (local ComfyUI) – own panel prompt, `<ref_image_N>` tags elsewhere.
 * `shownRefine`: the user's own wording for the image note when `refine` was rewritten.
 */
export function buildImageJob(p: Project, target: GenerateTarget, refine?: string, flavor: PromptFlavor = 'nano', shownRefine = refine): ImageJob {
  switch (target.kind) {
    case 'character':
      return retag(characterJob(p, target.characterId, target.variantId, refine, flavor, shownRefine), flavor);
    case 'world':
      return worldJob(p, target.worldId, target.variantId, flavor);
    case 'panel': {
      const job = panelJob(p, target.chapterId, target.panelId, refine, flavor, shownRefine);
      // A new panel image already has its Klein prompt; refine prompts still need the tags.
      return refine ? retag(job, flavor) : job;
    }
  }
}

function retag(job: ImageJob, flavor: PromptFlavor): ImageJob {
  return flavor === 'klein' ? { ...job, prompt: kleinRefTags(job.prompt) } : job;
}

/** Pixel size of about one megapixel for an aspect ratio like "16:9" (multiples of 16, for local models). */
export function megapixelSize(aspect: string): { width: number; height: number } {
  const [w, h] = aspect.split(':').map(Number);
  const ratio = w && h ? w / h : 1;
  const snap = (v: number) => Math.max(256, Math.round(v / 16) * 16);
  return { width: snap(1024 * Math.sqrt(ratio)), height: snap(1024 / Math.sqrt(ratio)) };
}

/** Adds freshly generated images to their target (newest first) and selects them where sensible. */
export function attachImages(d: Project, target: GenerateTarget, images: ImageRef[]): boolean {
  if (!images.length) return false;
  if (target.kind === 'character' || target.kind === 'world') {
    const owner = target.kind === 'character' ? d.characters.find((x) => x.id === target.characterId) : d.world.find((x) => x.id === target.worldId);
    if (!owner) return false;
    if (target.variantId) {
      const v = owner.variants.find((x) => x.id === target.variantId);
      if (!v) return false;
      v.images.unshift(...images);
      v.canonicalImageId ??= images[0].id;
    } else if ('sheets' in owner) {
      owner.sheets.unshift(...images);
      owner.canonicalSheetId ??= images[0].id;
    } else {
      owner.images.unshift(...images);
      owner.canonicalImageId ??= images[0].id;
    }
  } else {
    const f = findPanel(d, target.chapterId, target.panelId);
    if (!f) return false;
    f.panel.images.unshift(...images);
    f.panel.selectedImageId = images[0].id;
    f.panel.imageStale = false;
  }
  return true;
}
