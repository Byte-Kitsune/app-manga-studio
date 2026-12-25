import type { Dialogue, DialogueKind, ID, Panel, PanelFill, Project, SystemWindow } from '../types';
import { DIALOGUE_KINDS, PANEL_FILLS, SHOTS, newPanel, uid } from '../types';
import { cleanStrip } from './strip';

export interface RawDialogue {
  speakerId?: string | null;
  kind?: string;
  text?: string;
  /** kind "system": window header */
  title?: string;
  /** kind "system": "light" | "dark" */
  style?: string;
  /** kind "system": show a status snapshot */
  status?: { characterId?: string; snapshotId?: string; full?: boolean } | null;
  /** Joined to the previous bubble of the same speaker. */
  chain?: boolean;
}
export interface RawPanel {
  description?: string;
  shot?: string;
  characterIds?: string[];
  worldIds?: string[];
  /** character/world ID → variant ID */
  variantIds?: Record<string, string>;
  dialogue?: RawDialogue[];
  sfx?: string;
  /** Webtoon format only. */
  strip?: unknown;
  fill?: unknown;
}

export function cleanIds(p: Project, ids: unknown, kind: 'char' | 'world'): string[] {
  if (!Array.isArray(ids)) return [];
  const valid = new Set((kind === 'char' ? p.characters : p.world).map((x) => x.id));
  return ids.map(String).filter((id) => valid.has(id));
}

export function cleanShot(shot: unknown): string {
  return SHOTS.some((s) => s.id === shot) ? String(shot) : 'medium';
}

/** Old German dialogue kinds, still accepted in case the model returns them. */
const LEGACY_DIALOGUE_KINDS = new Map<string, DialogueKind>([
  ['sprache', 'speech'],
  ['gedanke', 'thought'],
  ['erzaehler', 'narration'],
  ['erzähler', 'narration'],
  ['schrei', 'shout'],
]);

export function cleanDialogueKind(kind: unknown, hasSpeaker: boolean): DialogueKind {
  const k = typeof kind === 'string' ? kind.trim().toLowerCase() : '';
  if (DIALOGUE_KINDS.some((d) => d.id === k)) return k as DialogueKind;
  return LEGACY_DIALOGUE_KINDS.get(k) ?? (hasSpeaker ? 'speech' : 'narration');
}

/** Keeps only assignments whose owner is in the panel and whose variant exists. */
export function cleanVariantIds(p: Project, raw: unknown, characterIds: ID[], worldIds: ID[]): Record<ID, ID> {
  const out: Record<ID, ID> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [owner, variant] of Object.entries(raw as Record<string, unknown>)) {
    const entry = characterIds.includes(owner)
      ? p.characters.find((c) => c.id === owner)
      : worldIds.includes(owner)
        ? p.world.find((w) => w.id === owner)
        : undefined;
    if (entry?.variants.some((v) => v.id === variant)) out[owner] = String(variant);
  }
  return out;
}

function cleanSystem(p: Project, d: RawDialogue): SystemWindow {
  const sys: SystemWindow = { title: String(d.title ?? '').trim() || 'STATUS' };
  if (d.style === 'dark') sys.style = 'dark';
  const st = d.status;
  if (st?.characterId && st.snapshotId) {
    const c = p.characters.find((x) => x.id === st.characterId);
    if (c?.statuses.some((s) => s.id === st.snapshotId)) sys.status = { characterId: c.id, snapshotId: String(st.snapshotId), full: Boolean(st.full) };
  }
  return sys;
}

export function cleanDialogue(p: Project, raw: unknown): Dialogue[] {
  if (!Array.isArray(raw)) return [];
  const chars = new Set(p.characters.map((c) => c.id));
  return (raw as RawDialogue[])
    .filter((d) => d && ((typeof d.text === 'string' && d.text.trim()) || (d.kind === 'system' && d.status)))
    .map((d) => {
      const kind = cleanDialogueKind(d.kind, !!d.speakerId);
      const out: Dialogue = {
        id: uid(),
        speakerId: kind !== 'system' && d.speakerId && chars.has(d.speakerId) ? d.speakerId : null,
        kind,
        text: String(d.text ?? '').trim(),
      };
      if (kind === 'system') out.system = cleanSystem(p, d);
      else if (d.chain) out.chain = true;
      return out;
    })
    .map((d, i, all) => {
      // A chain needs a previous bubble of the same speaker and kind.
      const prev = all[i - 1];
      if (d.chain && !(prev && prev.kind === d.kind && prev.speakerId === d.speakerId)) delete d.chain;
      return d;
    });
}

export function panelFromRaw(p: Project, raw: RawPanel): Panel {
  const characterIds = cleanIds(p, raw.characterIds, 'char').slice(0, 3);
  const worldIds = cleanIds(p, raw.worldIds, 'world');
  return newPanel({
    description: String(raw.description ?? ''),
    shot: cleanShot(raw.shot),
    characterIds,
    worldIds,
    variantIds: cleanVariantIds(p, raw.variantIds, characterIds, worldIds),
    dialogue: cleanDialogue(p, raw.dialogue),
    sfx: String(raw.sfx ?? ''),
    ...(raw.strip ? { strip: cleanStrip(raw.strip) } : {}),
    ...(PANEL_FILLS.includes(raw.fill as PanelFill) ? { fill: raw.fill as PanelFill } : {}),
  });
}
