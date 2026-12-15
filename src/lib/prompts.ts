import type { Chapter, Character, Dialogue, Page, Panel, Project, WorldEntry } from '../types';
import { DIALOGUE_KINDS, SHOTS } from '../types';

// ---------------------------------------------------------------- Context

/** The language the story itself is written in (falls back to English). */
export function storyLanguage(p: Project): string {
  return p.story.language?.trim() || 'English';
}

/** Instruction telling the model which language to write the story content in. */
function languageRule(p: Project): string {
  const lang = storyLanguage(p);
  return `LANGUAGE: Write ALL story content you produce (titles, page notes, panel descriptions, dialogue, SFX, summaries, character and world fields, ideas, reasons) in ${lang}. JSON keys and enum values (e.g. "shot", "kind") stay exactly in English as specified.`;
}

export function characterBrief(c: Character): string {
  const parts = [
    c.role && `Role: ${c.role}`,
    c.appearance && `Appearance: ${c.appearance}`,
    c.outfit && `Outfit: ${c.outfit}`,
    c.personality && `Personality: ${c.personality}`,
    c.backstory && `Backstory: ${c.backstory}`,
    c.notes && `Notes: ${c.notes}`,
  ].filter(Boolean);
  return `- [${c.id}] ${c.name || '(unnamed)'} — ${parts.join(' | ')}`;
}

export function worldBrief(w: WorldEntry): string {
  // Enum IDs are descriptive English on purpose: prompts never depend on the UI language.
  return `- [${w.id}] ${w.kind}: ${w.name} — ${w.description}${w.visual ? ` (Appearance: ${w.visual})` : ''}`;
}

export function bibleText(p: Project): string {
  const s = p.story;
  return [
    `TITLE: ${s.title}`,
    `STORY LANGUAGE: ${storyLanguage(p)}`,
    s.genre && `GENRE: ${s.genre}`,
    s.tone && `TONE: ${s.tone}`,
    s.premise && `PREMISE / STORY IDEA:\n${s.premise}`,
    s.arcNotes && `ROUGH STORY ARC / AUTHOR'S NOTES:\n${s.arcNotes}`,
    `CHARACTERS (IDs in square brackets):\n${p.characters.map(characterBrief).join('\n') || '(none yet)'}`,
    `WORLD (IDs in square brackets):\n${p.world.map(worldBrief).join('\n') || '(none yet)'}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function previousChaptersText(p: Project, chapterIndex: number): string {
  const prev = p.chapters.slice(0, chapterIndex);
  if (!prev.length) return 'This is the first chapter.';
  return prev
    .map((c, i) => `Chapter ${i + 1} "${c.title}": ${c.summary || c.goal || '(no summary)'}`)
    .join('\n');
}

export function upcomingChaptersText(p: Project, chapterIndex: number): string {
  const next = p.chapters.slice(chapterIndex + 1);
  if (!next.length) return '';
  return next.map((c, i) => `[${c.id}] Chapter ${chapterIndex + i + 2} "${c.title}" – planned: ${c.goal}`).join('\n');
}

function nameOf(p: Project, id: string | null): string {
  if (!id) return 'Narrator';
  return p.characters.find((c) => c.id === id)?.name ?? p.world.find((w) => w.id === id)?.name ?? id;
}

export function panelText(p: Project, panel: Panel, idx: number): string {
  const shot = panel.shot;
  const lines = [
    `  Panel ${idx + 1} [${panel.id}] (${shot}) Characters: ${panel.characterIds.map((id) => nameOf(p, id)).join(', ') || '–'}; Locations/world: ${panel.worldIds.map((id) => nameOf(p, id)).join(', ') || '–'}`,
    `    Image: ${panel.description}`,
    ...panel.dialogue.map(
      (d) => `    ${d.kind} ${nameOf(p, d.speakerId)}: "${d.text}"`,
    ),
    panel.sfx ? `    SFX: ${panel.sfx}` : '',
  ];
  return lines.filter(Boolean).join('\n');
}

export function chapterText(p: Project, ch: Chapter): string {
  return ch.pages
    .map((pg, i) => `Page ${i + 1} [${pg.id}]${pg.notes ? ` – ${pg.notes}` : ''}\n${pg.panels.map((pn, j) => panelText(p, pn, j)).join('\n')}`)
    .join('\n\n');
}

// ---------------------------------------------------------------- Story AI

export const STORY_SYSTEM = `You are an experienced manga writer and storyboard artist (name: Story Assistant).
You think in manga pages and panels and pay attention to pacing, clear visual storytelling, story arcs and page-turn cliffhangers.
Write all story content in the story language stated in the story bible; JSON keys and enum values always stay in English.
Stick strictly to the characters and the world the author has defined. Do not invent new main characters; extras are allowed (describe them without an ID).
Reply EXCLUSIVELY with valid JSON – no Markdown, no explanatory text.`;

const PANEL_SCHEMA = `{
  "description": "What can be seen in the image – visual, concrete, without dialogue text (poses, facial expressions, surroundings, motion)",
  "shot": "one of: ${SHOTS.map((s) => s.id).join(', ')}",
  "characterIds": ["IDs of the visible characters, max. 3"],
  "worldIds": ["IDs of locations/objects from the world that are visible"],
  "dialogue": [{ "speakerId": "character ID, or null for the narrator", "kind": "${DIALOGUE_KINDS.map((k) => k.id).join(' | ')}", "text": "short, max. ~20 words" }],
  "sfx": "sound effect onomatopoeia, or empty"
}`;

const PANEL_RULES = `Rules:
- 3 to 6 panels per page (splash pages with 1 panel only for big moments).
- At most 3 main characters per panel, preferably 1–2.
- At most 3 speech bubbles per panel, short sentences.
- Vary the shots deliberately.
- The "description" must be understandable to an artist on its own.`;

export function chapterPlanPrompt(p: Project, chIndex: number, pageCount: number, extra: string): string {
  const ch = p.chapters[chIndex];
  return `${bibleText(p)}

PREVIOUS CHAPTERS:
${previousChaptersText(p, chIndex)}

${upcomingChaptersText(p, chIndex) ? `CHAPTERS PLANNED FOR LATER:\n${upcomingChaptersText(p, chIndex)}\n` : ''}
TASK: Draft chapter ${chIndex + 1}${ch.title ? ` "${ch.title}"` : ''} as a manga storyboard with about ${pageCount} pages.
Goal / content of this chapter according to the author: ${ch.goal || '(open – continue the story in a meaningful way)'}
${extra ? `Additional requests: ${extra}` : ''}

${PANEL_RULES}

${languageRule(p)}

Response format:
{ "title": "chapter title", "pages": [ { "notes": "purpose of the page in one sentence", "panels": [ ${PANEL_SCHEMA} ] } ] }`;
}

export function pageRewritePrompt(p: Project, chIndex: number, pageIndex: number, instruction: string): string {
  const ch = p.chapters[chIndex];
  return `${bibleText(p)}

PREVIOUS CHAPTERS:
${previousChaptersText(p, chIndex)}

CURRENT CHAPTER ${chIndex + 1} "${ch.title}" (goal: ${ch.goal}):
${chapterText(p, ch)}

TASK: Rewrite page ${pageIndex + 1} so that it fits seamlessly between the previous and the following page.
Author's request: ${instruction || 'Improve the page (pacing, visual storytelling, dialogue).'}

${PANEL_RULES}

${languageRule(p)}

Response format:
{ "notes": "purpose of the page", "panels": [ ${PANEL_SCHEMA} ] }`;
}

export function ripplePrompt(p: Project, chIndex: number, diffText: string, instruction: string): string {
  const ch = p.chapters[chIndex];
  const upcoming = upcomingChaptersText(p, chIndex);
  return `${bibleText(p)}

PREVIOUS CHAPTERS:
${previousChaptersText(p, chIndex)}

CURRENT CHAPTER ${chIndex + 1} "${ch.title}" (goal: ${ch.goal}) – current state:
${chapterText(p, ch)}

${upcoming ? `CHAPTERS PLANNED FOR LATER:\n${upcoming}\n` : ''}
AUTHOR'S CHANGES SINCE THE LAST SYNC:
${diffText || '(no direct changes)'}
${instruction ? `\nADDITIONAL REQUEST FROM THE AUTHOR: ${instruction}` : ''}

TASK: Check which panels (especially those AFTER the changes) need to be adjusted so that plot, dialogue, what each character knows, props, injuries, locations and mood stay consistent – and to fulfil the request.
Only suggest necessary, concrete changes. Do NOT change the panels the author changed themselves unless they ask for it.
If this affects the goals of later chapters, suggest new goals.

${languageRule(p)}

Response format:
{
  "summary": "1–3 sentences: what the change brings about",
  "panelChanges": [ { "panelId": "...", "reason": "why", "description": "new (optional)", "shot": "optional", "characterIds": ["optional"], "worldIds": ["optional"], "dialogue": [ {"speakerId": "...", "kind": "${DIALOGUE_KINDS.map((k) => k.id).join(' | ')}", "text": "..."} ], "sfx": "optional" } ],
  "newPanels": [ { "afterPanelId": "...", "reason": "why", ...panel fields as above } ],
  "removePanels": [ { "panelId": "...", "reason": "why" } ],
  "chapterGoalChanges": [ { "chapterId": "...", "goal": "new goal", "reason": "why" } ]
}
Omit fields that do not change. "dialogue" always replaces the panel's entire dialogue list.`;
}

export function nextChapterIdeasPrompt(p: Project): string {
  return `${bibleText(p)}

PREVIOUS CHAPTERS:
${previousChaptersText(p, p.chapters.length)}

TASK: Suggest 3 clearly different options for what the NEXT chapter could look like. Take the premise and the rough story arc into account, but also surprise.

${languageRule(p)}

Response format: { "options": [ { "title": "chapter title", "goal": "what happens, 2–4 sentences", "why": "why this is exciting, 1 sentence" } ] }`;
}

export function chapterSummaryPrompt(p: Project, ch: Chapter): string {
  return `${bibleText(p)}

CHAPTER "${ch.title}":
${chapterText(p, ch)}

TASK: Summarize this chapter for the continuity of later chapters: plot, who knows what, state of the characters (injuries, outfits, possessions), open threads. 120 words at most.

${languageRule(p)}

Response format: { "summary": "..." }`;
}

export function characterDraftPrompt(p: Project, c: Character, idea: string): string {
  return `${bibleText(p)}

TASK: Flesh out the character "${c.name || 'new character'}". Author's idea: ${idea || '(use the existing fields)'}
Existing details: ${characterBrief(c)}
Keep everything the author has already set and add to / sharpen the rest.
"appearance" must be visually unambiguous (face shape, eyes, hairstyle, height, build, distinctive features), since it is used for character sheets. No colors if they would not be visible in a black-and-white manga – describe light/dark/patterns instead.

${languageRule(p)}

Response format: { "name": "", "role": "", "appearance": "", "outfit": "", "personality": "", "backstory": "" }`;
}

export function worldDraftPrompt(p: Project, w: WorldEntry, idea: string): string {
  return `${bibleText(p)}

TASK: Flesh out this world entry: ${worldBrief(w)}
Author's idea: ${idea || '(use the existing fields)'}
Keep what is already set. "visual" describes how it looks in a black-and-white manga.

${languageRule(p)}

Response format: { "name": "", "description": "", "visual": "" }`;
}

// ---------------------------------------------------------------- Image prompts

const BW_RULES =
  'Strictly black-and-white manga ink artwork with screentone shading. No color at all. No text, no letters, no speech bubbles, no captions, no watermark, no signature.';

export function characterSheetPrompt(p: Project, c: Character): string {
  return `Character reference sheet (model sheet) for a black-and-white Japanese manga.
Art style: ${p.story.artStyle}.
Character: ${c.name}. Appearance: ${c.appearance}. Outfit: ${c.outfit}. Personality (show it in the expressions): ${c.personality}.
Layout: a full-body turnaround with front view, three-quarter view, side profile and back view standing side by side, plus a row of four head close-ups with different expressions (neutral, happy, angry, surprised). Plain white background. Identical proportions, face and outfit in every view.
${BW_RULES}`;
}

export function sheetRefinePrompt(instruction: string): string {
  return `Edit this character reference sheet: ${instruction}.
Keep everything else exactly the same – same character identity, same layout, same art style. ${BW_RULES}`;
}

export function worldImagePrompt(p: Project, w: WorldEntry): string {
  const subject =
    w.kind === 'location'
      ? 'Background / establishing reference illustration of this location, no people'
      : w.kind === 'creature'
        ? 'Creature reference sheet with front and side view on white background'
        : w.kind === 'object'
          ? 'Object reference sheet with several angles on white background'
          : 'Concept illustration';
  return `${subject} for a black-and-white Japanese manga.
Art style: ${p.story.artStyle}.
${w.name}: ${w.description}. ${w.visual ? `Visual details: ${w.visual}.` : ''}
${BW_RULES}`;
}

export interface PanelRefs {
  characters: { c: Character; refIndex: number | null }[];
  world: { w: WorldEntry; refIndex: number | null }[];
  continuityIndex: number | null;
  bubbleArea: string | null;
}

export function panelPrompt(p: Project, panel: Panel, refs: PanelRefs): string {
  const shot = SHOTS.find((s) => s.id === panel.shot)?.en ?? panel.shot;
  const chars = refs.characters
    .map(
      ({ c, refIndex }) =>
        `- ${c.name}${refIndex ? ` (must match reference image ${refIndex} exactly: face, hairstyle, proportions, outfit)` : ''}: ${c.appearance}. Outfit: ${c.outfit}.`,
    )
    .join('\n');
  const world = refs.world
    .map(({ w, refIndex }) => `- ${w.name}${refIndex ? ` (see reference image ${refIndex})` : ''}: ${w.visual || w.description}`)
    .join('\n');
  return `A single manga panel (exactly one image, no panel grid, no borders).
Art style: ${p.story.artStyle}.
Camera: ${shot}.
Scene: ${panel.description}
${chars ? `Characters in this panel:\n${chars}` : 'No main characters in this panel.'}
${world ? `Setting / objects:\n${world}` : ''}
${refs.continuityIndex ? `Reference image ${refs.continuityIndex} is the previous panel of the same scene: keep environment, lighting and outfits continuous, but use a new composition as described.` : ''}
${refs.bubbleArea ? `Leave some calm empty space in the ${refs.bubbleArea} of the image for speech bubbles that will be added later.` : ''}
${BW_RULES}`;
}

export function panelRefinePrompt(instruction: string, refs: PanelRefs): string {
  const chars = refs.characters
    .filter((x) => x.refIndex)
    .map(({ c, refIndex }) => `${c.name} must match reference image ${refIndex}`)
    .join('; ');
  return `Edit image 1 (a manga panel): ${instruction}.
Keep the composition, art style and everything not mentioned unchanged. ${chars ? `${chars}.` : ''}
${BW_RULES}`;
}

// ---------------------------------------------------------------- Diff for the impact check

interface PanelSnap {
  id: string;
  description: string;
  shot: string;
  characterIds: string[];
  worldIds: string[];
  dialogue: { speakerId: string | null; kind: string; text: string }[];
  sfx: string;
}

export function snapshotChapter(ch: Chapter): string {
  const snap = ch.pages.map((pg) => ({
    id: pg.id,
    panels: pg.panels.map<PanelSnap>((pn) => ({
      id: pn.id,
      description: pn.description,
      shot: pn.shot,
      characterIds: [...pn.characterIds],
      worldIds: [...pn.worldIds],
      dialogue: pn.dialogue.map((d: Dialogue) => ({ speakerId: d.speakerId, kind: d.kind, text: d.text })),
      sfx: pn.sfx,
    })),
  }));
  return JSON.stringify(snap);
}

export function diffChapter(p: Project, ch: Chapter): { text: string; firstChangedPanelId: string | null } {
  if (!ch.baseline) return { text: '', firstChangedPanelId: null };
  const before = JSON.parse(ch.baseline) as { id: string; panels: PanelSnap[] }[];
  const after = JSON.parse(snapshotChapter(ch)) as { id: string; panels: PanelSnap[] }[];
  const beforeMap = new Map<string, PanelSnap>();
  before.forEach((pg) => pg.panels.forEach((pn) => beforeMap.set(pn.id, pn)));
  const afterIds = new Set<string>();
  const out: string[] = [];
  let first: string | null = null;
  const loc = (pageIdx: number, panelIdx: number) => `Page ${pageIdx + 1}, panel ${panelIdx + 1}`;
  const fmt = (s: PanelSnap) => {
    const fake = { ...s, images: [], useContinuity: false } as unknown as Panel;
    return panelText(p, fake, 0).split('\n').slice(1).join('\n');
  };
  after.forEach((pg, i) =>
    pg.panels.forEach((pn, j) => {
      afterIds.add(pn.id);
      const old = beforeMap.get(pn.id);
      if (!old) {
        out.push(`NEW ${loc(i, j)} [${pn.id}]:\n${fmt(pn)}`);
        first ??= pn.id;
      } else if (JSON.stringify(old) !== JSON.stringify(pn)) {
        out.push(`CHANGED ${loc(i, j)} [${pn.id}]\n  before:\n${fmt(old)}\n  now:\n${fmt(pn)}`);
        first ??= pn.id;
      }
    }),
  );
  before.forEach((pg) =>
    pg.panels.forEach((pn) => {
      if (!afterIds.has(pn.id)) out.push(`DELETED [${pn.id}]:\n${fmt(pn)}`);
    }),
  );
  return { text: out.join('\n\n'), firstChangedPanelId: first };
}

export function pageOfPanel(ch: Chapter, panelId: string): { page: Page; pageIndex: number; panelIndex: number } | null {
  for (let i = 0; i < ch.pages.length; i++) {
    const j = ch.pages[i].panels.findIndex((pn) => pn.id === panelId);
    if (j >= 0) return { page: ch.pages[i], pageIndex: i, panelIndex: j };
  }
  return null;
}
