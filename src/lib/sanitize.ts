import type { Dialogue, DialogueKind, Panel, Project } from '../types';
import { DIALOGUE_KINDS, SHOTS, newPanel, uid } from '../types';

export interface RawDialogue {
  speakerId?: string | null;
  kind?: string;
  text?: string;
}
export interface RawPanel {
  description?: string;
  shot?: string;
  characterIds?: string[];
  worldIds?: string[];
  dialogue?: RawDialogue[];
  sfx?: string;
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

export function cleanDialogue(p: Project, raw: unknown): Dialogue[] {
  if (!Array.isArray(raw)) return [];
  const chars = new Set(p.characters.map((c) => c.id));
  return (raw as RawDialogue[])
    .filter((d) => d && typeof d.text === 'string' && d.text.trim())
    .map((d) => ({
      id: uid(),
      speakerId: d.speakerId && chars.has(d.speakerId) ? d.speakerId : null,
      kind: cleanDialogueKind(d.kind, !!d.speakerId),
      text: d.text!.trim(),
    }));
}

export function panelFromRaw(p: Project, raw: RawPanel): Panel {
  return newPanel({
    description: String(raw.description ?? ''),
    shot: cleanShot(raw.shot),
    characterIds: cleanIds(p, raw.characterIds, 'char').slice(0, 3),
    worldIds: cleanIds(p, raw.worldIds, 'world'),
    dialogue: cleanDialogue(p, raw.dialogue),
    sfx: String(raw.sfx ?? ''),
  });
}
