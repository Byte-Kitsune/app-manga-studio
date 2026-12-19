/**
 * Project operations shared by the app and the MCP server, so both keep references consistent.
 */
import type { Character, ID, ImageRef, Panel, Project, StatusField, StatusSnapshot, Variant, WorldEntry } from '../types';

function forEachPanel(p: Project, fn: (pn: Panel) => void) {
  p.chapters.forEach((ch) => ch.pages.forEach((pg) => pg.panels.forEach(fn)));
}

/** Deletes a character and every reference to it (its dialogue becomes narration). */
export function removeCharacter(p: Project, id: ID) {
  p.characters = p.characters.filter((c) => c.id !== id);
  forEachPanel(p, (pn) => {
    pn.characterIds = pn.characterIds.filter((x) => x !== id);
    delete pn.variantIds[id];
    if (pn.speakerPos) delete pn.speakerPos[id];
    pn.dialogue.forEach((d) => {
      if (d.speakerId === id) d.speakerId = null;
      if (d.system?.status?.characterId === id) delete d.system.status;
    });
  });
}

/** Deletes a world entry and every reference to it; child entries move up to its parent. */
export function removeWorldEntry(p: Project, id: ID) {
  const parent = p.world.find((w) => w.id === id)?.parentId ?? null;
  p.world = p.world.filter((w) => w.id !== id);
  p.world.forEach((w) => {
    if (w.parentId === id) w.parentId = parent;
  });
  forEachPanel(p, (pn) => {
    pn.worldIds = pn.worldIds.filter((x) => x !== id);
    delete pn.variantIds[id];
  });
}

/** Deletes a variant of a character or world entry and unassigns it from all panels. */
export function removeVariant(p: Project, ownerId: ID, variantId: ID) {
  const owner = p.characters.find((c) => c.id === ownerId) ?? p.world.find((w) => w.id === ownerId);
  if (owner) owner.variants = owner.variants.filter((v) => v.id !== variantId);
  forEachPanel(p, (pn) => {
    if (pn.variantIds[ownerId] === variantId) delete pn.variantIds[ownerId];
  });
}

export function removeStatusSnapshot(p: Project, characterId: ID, snapshotId: ID) {
  const c = p.characters.find((x) => x.id === characterId);
  if (c) c.statuses = c.statuses.filter((s) => s.id !== snapshotId);
  forEachPanel(p, (pn) =>
    pn.dialogue.forEach((d) => {
      if (d.system?.status?.snapshotId === snapshotId) delete d.system.status;
    }),
  );
}

export function removeArc(p: Project, arcId: ID) {
  p.arcs = p.arcs.filter((a) => a.id !== arcId);
  p.chapters.forEach((ch) => {
    if (ch.arcId === arcId) ch.arcId = null;
  });
}

/** Would setting `parentId` as parent of `id` create a cycle? */
export function createsCycle(p: Project, id: ID, parentId: ID | null): boolean {
  let cur = parentId;
  for (let guard = 0; cur && guard < 1000; guard++) {
    if (cur === id) return true;
    cur = p.world.find((w) => w.id === cur)?.parentId ?? null;
  }
  return false;
}

/** Panels drawn as a solid fill need no generated image. */
export function needsImage(pn: Panel): boolean {
  return !pn.fill;
}

/** The panel's picture content changed: mark its image and its layout sketch as outdated. */
export function markVisualChange(pn: Panel) {
  if (pn.images.length) pn.imageStale = true;
  if (pn.sketch) pn.sketchStale = true;
}

// ---------------------------------------------------------------- looks

/** What a character looks like in a given variant (empty variant fields fall back to the base). */
export interface CharacterLook {
  name: string;
  variant: Variant | null;
  appearance: string;
  outfit: string;
  /** Reference image of this look: the variant's main image, else the base main sheet. */
  image: ImageRef | null;
}

export function characterLook(c: Character, variantId?: ID | null): CharacterLook {
  const v = (variantId && c.variants.find((x) => x.id === variantId)) || null;
  const base = c.sheets.find((s) => s.id === c.canonicalSheetId) ?? null;
  const own = v ? (v.images.find((i) => i.id === v.canonicalImageId) ?? null) : null;
  return {
    name: v ? `${c.name} (${v.name})` : c.name,
    variant: v,
    appearance: v?.appearance.trim() || c.appearance,
    outfit: v?.outfit.trim() || c.outfit,
    image: v ? own ?? base : base,
  };
}

export interface WorldLook {
  name: string;
  variant: Variant | null;
  visual: string;
  image: ImageRef | null;
}

export function worldLook(w: WorldEntry, variantId?: ID | null): WorldLook {
  const v = (variantId && w.variants.find((x) => x.id === variantId)) || null;
  const base = w.images.find((i) => i.id === w.canonicalImageId) ?? null;
  const own = v ? (v.images.find((i) => i.id === v.canonicalImageId) ?? null) : null;
  return {
    name: v ? `${w.name} (${v.name})` : w.name,
    variant: v,
    visual: v?.appearance.trim() || w.visual || w.description,
    image: v ? own ?? base : base,
  };
}

/** True if the variant has its own main image (otherwise panels fall back to the base image). */
export function variantHasImage(v: Variant): boolean {
  return v.images.some((i) => i.id === v.canonicalImageId);
}

// ---------------------------------------------------------------- status

export function findSnapshot(p: Project, characterId: ID, snapshotId: ID): { c: Character; s: StatusSnapshot } | null {
  const c = p.characters.find((x) => x.id === characterId);
  const s = c?.statuses.find((x) => x.id === snapshotId);
  return c && s ? { c, s } : null;
}

/** Visible fields of a snapshot, grouped in their original order. */
export function statusGroups(s: StatusSnapshot, full: boolean): { group: string; fields: StatusField[] }[] {
  const out: { group: string; fields: StatusField[] }[] = [];
  for (const f of s.fields) {
    if (f.hidden && !full) continue;
    const last = out[out.length - 1];
    if (last && last.group === f.group) last.fields.push(f);
    else out.push({ group: f.group, fields: [f] });
  }
  return out;
}

/** All images in the project by ID (sheets, variants, world, panels, style references). */
export function allImages(p: Project): Map<ID, ImageRef> {
  const m = new Map<ID, ImageRef>();
  const add = (imgs: ImageRef[]) => imgs.forEach((i) => m.set(i.id, i));
  add(p.story.styleRefs);
  p.characters.forEach((c) => {
    add(c.sheets);
    c.variants.forEach((v) => add(v.images));
  });
  p.world.forEach((w) => {
    add(w.images);
    w.variants.forEach((v) => add(v.images));
  });
  forEachPanel(p, (pn) => add(pn.images));
  return m;
}
