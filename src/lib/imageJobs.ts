/**
 * Builds image generation jobs (prompt + reference images + aspect ratio) for characters, world
 * entries and panels. Pure functions – the server executes the jobs (see server/generate.ts).
 */
import type { Chapter, ImageRef, Panel, Project } from '../types';
import { nearestAspect, panelRects, resolveLayout } from './layouts';
import {
  characterSheetPrompt,
  panelPrompt,
  panelRefinePrompt,
  sheetRefinePrompt,
  worldImagePrompt,
  type PanelRefs,
} from './prompts';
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

function previousPanelImage(ch: Chapter, pageIndex: number, panelIndex: number): ImageRef | null {
  let prev: Panel | undefined;
  if (panelIndex > 0) prev = ch.pages[pageIndex].panels[panelIndex - 1];
  else if (pageIndex > 0) {
    const pp = ch.pages[pageIndex - 1].panels;
    prev = pp[pp.length - 1];
  }
  return prev?.images.find((i) => i.id === prev!.selectedImageId) ?? null;
}

function collectRefs(p: Project, panel: Panel, startIndex: number, continuity: ImageRef | null) {
  const refs: ImageRef[] = [];
  const info: PanelRefs = { characters: [], world: [], continuityIndex: null, bubbleArea: null };
  for (const cid of panel.characterIds.slice(0, 4)) {
    const c = p.characters.find((x) => x.id === cid);
    if (!c) continue;
    const sheet = c.sheets.find((s) => s.id === c.canonicalSheetId);
    if (sheet) {
      refs.push(sheet);
      info.characters.push({ c, refIndex: startIndex + refs.length });
    } else info.characters.push({ c, refIndex: null });
  }
  for (const wid of panel.worldIds.slice(0, 3)) {
    const w = p.world.find((x) => x.id === wid);
    if (!w) continue;
    const img = w.images.find((i) => i.id === w.canonicalImageId);
    if (img && refs.length < 12) {
      refs.push(img);
      info.world.push({ w, refIndex: startIndex + refs.length });
    } else info.world.push({ w, refIndex: null });
  }
  if (continuity) {
    refs.push(continuity);
    info.continuityIndex = startIndex + refs.length;
  }
  return { refs, info };
}

/** Panel aspect ratio from the page layout (identical for both reading directions). */
function panelAspect(ch: Chapter, pageIndex: number, panelIndex: number): string {
  const page = ch.pages[pageIndex];
  const layout = resolveLayout(page.layoutId, page.panels.length);
  const r = panelRects(layout, 'rtl')[panelIndex];
  return r ? nearestAspect(r.w, r.h) : '1:1';
}

function panelJob(p: Project, chapterId: string, panelId: string, refine?: string): ImageJob {
  const found = findPanel(p, chapterId, panelId);
  if (!found) throw new Error(t('lib.panelGen.panelNotFound'));
  const { ch, pageIndex, panelIndex, panel } = found;
  const aspectRatio = panelAspect(ch, pageIndex, panelIndex);

  if (refine) {
    const current = panel.images.find((i) => i.id === panel.selectedImageId);
    if (!current) throw new Error(t('lib.panelGen.noSelectedImage'));
    const { refs, info } = collectRefs(p, panel, 1, null);
    return {
      prompt: panelRefinePrompt(refine, info),
      references: [current, ...refs],
      aspectRatio,
      note: t('lib.panelGen.refinedNote', { instruction: refine }),
      costLabel: t('chapter.inspector.refineCost'),
    };
  }

  if (!panel.description.trim()) throw new Error(t('lib.panelGen.noDescription'));
  const continuity = panel.useContinuity ? previousPanelImage(ch, pageIndex, panelIndex) : null;
  const { refs, info } = collectRefs(p, panel, 0, continuity);
  if (panel.dialogue.some((d) => d.text.trim())) info.bubbleArea = 'upper part';
  return {
    prompt: panelPrompt(p, panel, info),
    references: refs,
    aspectRatio,
    note: t('lib.panelGen.panelNote', { page: pageIndex + 1, panel: panelIndex + 1 }),
    costLabel: t('chapter.inspector.generateCost'),
  };
}

function characterJob(p: Project, characterId: string, refine?: string): ImageJob {
  const c = p.characters.find((x) => x.id === characterId);
  if (!c) throw new Error(t('lib.panelGen.characterNotFound'));
  if (refine) {
    const canonical = c.sheets.find((s) => s.id === c.canonicalSheetId);
    if (!canonical) throw new Error(t('characters.refine.noCanonical'));
    return {
      prompt: sheetRefinePrompt(refine),
      references: [canonical],
      aspectRatio: '16:9',
      note: t('characters.notes.refined', { instruction: refine }),
      costLabel: t('characters.refine.cost', { name: c.name }),
    };
  }
  if (!c.appearance.trim()) throw new Error(t('characters.sheet.needAppearance'));
  return {
    prompt: characterSheetPrompt(p, c),
    references: [],
    aspectRatio: '16:9',
    note: t('characters.notes.newSheet'),
    costLabel: t('characters.sheet.cost', { name: c.name }),
  };
}

function worldJob(p: Project, worldId: string): ImageJob {
  const w = p.world.find((x) => x.id === worldId);
  if (!w) throw new Error(t('lib.panelGen.worldNotFound'));
  return {
    prompt: worldImagePrompt(p, w),
    references: [],
    aspectRatio: w.kind === 'location' ? '16:9' : '4:3',
    note: t('world.image.note'),
    costLabel: t('world.image.cost', { name: w.name }),
  };
}

export function buildImageJob(p: Project, target: GenerateTarget, refine?: string): ImageJob {
  switch (target.kind) {
    case 'character':
      return characterJob(p, target.characterId, refine);
    case 'world':
      return worldJob(p, target.worldId);
    case 'panel':
      return panelJob(p, target.chapterId, target.panelId, refine);
  }
}

/** Adds freshly generated images to their target (newest first) and selects them where sensible. */
export function attachImages(d: Project, target: GenerateTarget, images: ImageRef[]): boolean {
  if (!images.length) return false;
  if (target.kind === 'character') {
    const c = d.characters.find((x) => x.id === target.characterId);
    if (!c) return false;
    c.sheets.unshift(...images);
    if (!c.canonicalSheetId) c.canonicalSheetId = images[0].id;
  } else if (target.kind === 'world') {
    const w = d.world.find((x) => x.id === target.worldId);
    if (!w) return false;
    w.images.unshift(...images);
    if (!w.canonicalImageId) w.canonicalImageId = images[0].id;
  } else {
    const f = findPanel(d, target.chapterId, target.panelId);
    if (!f) return false;
    f.panel.images.unshift(...images);
    f.panel.selectedImageId = images[0].id;
    f.panel.imageStale = false;
  }
  return true;
}
