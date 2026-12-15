import type { DialogueKind, Project, WorldKind } from '../types';

/** Version 1 (German prototype) used German enum values. */
const WORLD_KIND_V1: Record<string, WorldKind> = {
  ort: 'location',
  fraktion: 'faction',
  objekt: 'object',
  kreatur: 'creature',
  lore: 'lore',
  regel: 'rule',
  sonstiges: 'other',
};

const DIALOGUE_KIND_V1: Record<string, DialogueKind> = {
  sprache: 'speech',
  gedanke: 'thought',
  erzaehler: 'narration',
  schrei: 'shout',
};

const COST_KIND_V1: Record<string, 'image' | 'text'> = { bild: 'image', text: 'text' };

/**
 * Brings a stored project (server data or backup) up to the current schema.
 * Safe to call on projects that are already current.
 */
export function migrateProject(raw: unknown): Project {
  // Deliberately loose typing: older versions differ in enum values and fields.
  const p = raw as Omit<Project, 'version'> & { version: number };
  if (p.version === 1) {
    p.world = p.world.map((w) => ({ ...w, kind: WORLD_KIND_V1[w.kind] ?? w.kind }));
    for (const ch of p.chapters) {
      for (const page of ch.pages) {
        for (const panel of page.panels) {
          panel.dialogue = panel.dialogue.map((d) => ({ ...d, kind: DIALOGUE_KIND_V1[d.kind] ?? d.kind }));
        }
      }
      // The baseline snapshot used the old enum values; drop it so the next impact check re-syncs.
      ch.baseline = undefined;
    }
    p.costs = p.costs.map((c) => ({ ...c, kind: COST_KIND_V1[c.kind] ?? c.kind }));
    // v1 prompts were German, so existing stories were written in German.
    p.story = { ...p.story, language: p.story.language || 'German' };
    p.version = 2;
  }
  p.story.language ||= 'English';
  return p as Project;
}
