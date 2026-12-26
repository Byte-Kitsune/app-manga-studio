import type { Chapter, Character, Dialogue, ImageRef, Page, Panel, Project, StatusSnapshot, Variant, WorldEntry } from '../types';
import { DIALOGUE_KINDS, SHOTS, STRIP_ASPECTS } from '../types';
import type { CharacterLook, WorldLook } from './projectOps';
import { characterLook, findSnapshot } from './projectOps';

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

function variantBrief(v: Variant, withOutfit: boolean): string {
  const parts = [v.appearance && `appearance: ${v.appearance}`, withOutfit && v.outfit && `outfit: ${v.outfit}`, v.notes && `notes: ${v.notes}`].filter(Boolean);
  return `[${v.id}] ${v.name}${parts.length ? ` (${parts.join('; ')})` : ''}`;
}

/** One line per snapshot; hidden fields are marked so the AI knows who can see them. */
export function statusBrief(s: StatusSnapshot): string {
  const fields = s.fields.map((f) => `${f.group ? `${f.group}/` : ''}${f.label}: ${f.value}${f.hidden ? ' (hidden)' : ''}`);
  return `[${s.id}] ${s.label}: ${fields.join(', ') || '(empty)'}`;
}

export function characterBrief(c: Character): string {
  const parts = [
    c.role && `Role: ${c.role}`,
    c.appearance && `Appearance: ${c.appearance}`,
    c.outfit && `Outfit: ${c.outfit}`,
    c.personality && `Personality: ${c.personality}`,
    c.backstory && `Backstory: ${c.backstory}`,
    c.notes && `Notes: ${c.notes}`,
    c.variants.length && `Looks/variants: ${c.variants.map((v) => variantBrief(v, true)).join(' · ')}`,
    c.statuses.length && `Status snapshots: ${c.statuses.map(statusBrief).join(' · ')}`,
  ].filter(Boolean);
  return `- [${c.id}] ${c.name || '(unnamed)'} — ${parts.join(' | ')}`;
}

export function worldBrief(w: WorldEntry, all: WorldEntry[] = []): string {
  // Enum IDs are descriptive English on purpose: prompts never depend on the UI language.
  const parent = w.parentId ? all.find((x) => x.id === w.parentId) : undefined;
  const variants = w.variants.length ? ` Variants: ${w.variants.map((v) => variantBrief(v, false)).join(' · ')}` : '';
  return `- [${w.id}] ${w.kind}: ${w.name}${parent ? ` (part of ${parent.name})` : ''} — ${w.description}${w.visual ? ` (Appearance: ${w.visual})` : ''}${variants}`;
}

function arcOf(p: Project, ch: Chapter): string {
  const arc = ch.arcId ? p.arcs.find((a) => a.id === ch.arcId) : undefined;
  return [arc && `arc "${arc.title}"`, ch.timeframe && `time: ${ch.timeframe}`].filter(Boolean).join(', ');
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
    p.arcs.length && `ARCS:\n${p.arcs.map((a) => `- ${a.title}${a.timeframe ? ` (${a.timeframe})` : ''}: ${a.summary}`).join('\n')}`,
    `CHARACTERS (IDs in square brackets):\n${p.characters.map(characterBrief).join('\n') || '(none yet)'}`,
    `WORLD (IDs in square brackets):\n${p.world.map((w) => worldBrief(w, p.world)).join('\n') || '(none yet)'}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function previousChaptersText(p: Project, chapterIndex: number): string {
  const prev = p.chapters.slice(0, chapterIndex);
  if (!prev.length) return 'This is the first chapter.';
  return prev
    .map((c, i) => `Chapter ${i + 1} "${c.title}"${arcOf(p, c) ? ` (${arcOf(p, c)})` : ''}: ${c.summary || c.goal || '(no summary)'}`)
    .join('\n');
}

export function upcomingChaptersText(p: Project, chapterIndex: number): string {
  const next = p.chapters.slice(chapterIndex + 1);
  if (!next.length) return '';
  return next.map((c, i) => `[${c.id}] Chapter ${chapterIndex + i + 2} "${c.title}"${arcOf(p, c) ? ` (${arcOf(p, c)})` : ''} – planned: ${c.goal}`).join('\n');
}

function nameOf(p: Project, id: string | null, variantId?: string): string {
  if (!id) return 'Narrator';
  const e = p.characters.find((c) => c.id === id) ?? p.world.find((w) => w.id === id);
  if (!e) return id;
  const v = variantId ? e.variants.find((x) => x.id === variantId) : undefined;
  return v ? `${e.name} (${v.name})` : e.name;
}

function dialogueText(p: Project, d: Dialogue): string {
  if (d.kind !== 'system') return `${d.kind} ${nameOf(p, d.speakerId)}: "${d.text}"`;
  const st = d.system?.status && findSnapshot(p, d.system.status.characterId, d.system.status.snapshotId);
  const status = st ? ` [status of ${st.c.name}, snapshot "${st.s.label}"${d.system!.status!.full ? ', incl. hidden fields' : ''}]` : '';
  return `system window "${d.system?.title ?? ''}"${status}: "${d.text.replace(/\n/g, ' / ')}"`;
}

export function panelText(p: Project, panel: Panel, idx: number): string {
  const shot = panel.shot;
  const v = panel.variantIds ?? {};
  const lines = [
    `  Panel ${idx + 1} [${panel.id}] (${shot}) Characters: ${panel.characterIds.map((id) => nameOf(p, id, v[id])).join(', ') || '–'}; Locations/world: ${panel.worldIds.map((id) => nameOf(p, id, v[id])).join(', ') || '–'}`,
    `    Image: ${panel.description}`,
    ...panel.dialogue.map((d) => `    ${dialogueText(p, d)}`),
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
  "variantIds": { "character or world ID": "variant ID (look/version shown in this panel; omit for the base look)" },
  "dialogue": [{ "speakerId": "character ID, or null for the narrator", "kind": "${DIALOGUE_KINDS.map((k) => k.id).join(' | ')}", "text": "one natural sentence or thought, max. ~25 words", "chain": "optional true: joined to the previous bubble of the same speaker – for a longer sentence split over two bubbles", "title": "only for kind system: window header, e.g. STATUS, NEW SKILL, QUEST", "status": "only for kind system, optional: { characterId, snapshotId, full } to show a status snapshot" }],
  "sfx": "sound effect onomatopoeia, or empty",
  "fill": "optional, only for panels without a picture: black | white (transitions, silence) | impact (black with a white flash) | structure (black with faint geometric lines); omit for normal panels"
}`;

const PANEL_RULES = `Rules:
- LAYOUT_RULE
- At most 3 main characters per panel, preferably 1–2.
- Usually 1–2 bubbles per panel (thoughts, speech, narration all count), never more than 3 (a chain of two joined bubbles counts as one). Cut lines the picture already says – what remains must still make sense.
- Write dialogue and thoughts the way real people talk and think: whole, natural sentences with connecting words and personality – never telegram style or strings of fragments. A deliberately terse character may stay terse; everyone else speaks normally. If a thought needs more room, split it over two chained bubbles instead of chopping it into fragments.
- Pick the matching look/variant of characters and objects (age, outfit, grade) via "variantIds".
- "broadcast" dialogue is a voice from a loudspeaker, radio or TV (speakerId null) – good for announcements, slogans and background noise of the world.
- "system" dialogue is a game-UI window (status, new skill, quest) drawn by the app – use it sparingly, only at key moments; its text may have several short lines separated by newlines.
- Vary the shots deliberately.
- The "description" must be understandable to an artist on its own.`;

const PAGE_LAYOUT_RULE =
  '2 to 5 panels per page, mostly large full-width panels; small detail shots (hands, objects, reactions) can be extra panels. Use a 1-panel splash page for big moments.';
const STRIP_LAYOUT_RULE = `Webtoon format: the chapter is ONE vertical scroll strip read on a phone; each "page" is just a section of it (3 to 8 panels stacked top to bottom, each spanning the width of the strip).
- Pace with white space via "strip.gap": 0 = rapid action, 1 = normal, 2 = a beat / room for a speech bubble above the panel, 3 = scene or time change.
- Shape via "strip.aspect": wide (21:9, 16:9) for establishing shots and quick beats, tall (3:4, 2:3, 9:16) for dramatic vertical moments, falls and reveals.
- Slanted edges ("strip.slantTop"/"slantBottom", -1…1, positive rises to the right) for action and tension only; "strip.fullWidth" for big moments.
- "strip.overlay": "left" | "right" lays a small panel over the lower corner of the previous one – for reaction shots and inserts that happen at the same moment.`;

function panelRules(p: Project): string {
  return PANEL_RULES.replace('LAYOUT_RULE', p.story.format === 'webtoon' ? STRIP_LAYOUT_RULE : PAGE_LAYOUT_RULE);
}

function panelSchema(p: Project): string {
  if (p.story.format !== 'webtoon') return PANEL_SCHEMA;
  return PANEL_SCHEMA.replace(
    /\n}$/,
    `,\n  "strip": { "aspect": "one of: ${STRIP_ASPECTS.join(', ')}", "gap": 0, "slantTop": 0, "slantBottom": 0, "fullWidth": false }\n}`,
  );
}

export function chapterPlanPrompt(p: Project, chIndex: number, pageCount: number, extra: string): string {
  const ch = p.chapters[chIndex];
  return `${bibleText(p)}

PREVIOUS CHAPTERS:
${previousChaptersText(p, chIndex)}

${upcomingChaptersText(p, chIndex) ? `CHAPTERS PLANNED FOR LATER:\n${upcomingChaptersText(p, chIndex)}\n` : ''}
TASK: Draft chapter ${chIndex + 1}${ch.title ? ` "${ch.title}"` : ''}${arcOf(p, ch) ? ` (${arcOf(p, ch)})` : ''} as a manga storyboard with about ${pageCount} pages.
Goal / content of this chapter according to the author: ${ch.goal || '(open – continue the story in a meaningful way)'}
${extra ? `Additional requests: ${extra}` : ''}

${panelRules(p)}

${languageRule(p)}

Response format:
{ "title": "chapter title", "pages": [ { "notes": "purpose of the page in one sentence", "panels": [ ${panelSchema(p)} ] } ] }`;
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

${panelRules(p)}

${languageRule(p)}

Response format:
{ "notes": "purpose of the page", "panels": [ ${panelSchema(p)} ] }`;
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
"appearance" must be visually unambiguous (face shape, eyes, hairstyle, height, build, distinctive features), since it is used for character sheets. ${p.story.palette === 'color' ? 'Name concrete colours (hair, eyes, skin, outfit) – the comic is in full colour.' : 'No colors if they would not be visible in a black-and-white manga – describe light/dark/patterns instead.'}

${languageRule(p)}

Response format: { "name": "", "role": "", "appearance": "", "outfit": "", "personality": "", "backstory": "" }`;
}

export function worldDraftPrompt(p: Project, w: WorldEntry, idea: string): string {
  return `${bibleText(p)}

TASK: Flesh out this world entry: ${worldBrief(w, p.world)}
Author's idea: ${idea || '(use the existing fields)'}
Keep what is already set. "visual" describes how it looks in ${comicKind(p)}.

${languageRule(p)}

Response format: { "name": "", "description": "", "visual": "" }`;
}

// ---------------------------------------------------------------- Image prompts

/** What kind of comic the images are for – webtoons must not drift into a Japanese manga look. */
function comicKind(p: Project): string {
  // Avoid naming a country ("Korean", "Chinese"): it makes the image model paint sound effects in that script.
  if (p.story.palette === 'color') return p.story.format === 'webtoon' ? 'a full-colour webtoon (digital vertical-scroll comic)' : 'a full-colour manga';
  return p.story.format === 'webtoon' ? 'a black-and-white webtoon (digital vertical-scroll comic, manhwa art style)' : 'a black-and-white manga';
}

const BW_RULE =
  'Strictly black-and-white artwork (ink lines and grayscale). No color at all – objects described with a colour (e.g. a red button) are still drawn in black, white and grey.';
const COLOR_RULE = 'Full-colour artwork; use the colours given in the descriptions.';
const NO_TEXT_RULE =
  'No text of any kind: no letters, digits, names, titles, labels, notes, captions, speech bubbles, watermark or signature, and no sound-effect lettering or onomatopoeia in any script (Latin, Korean, Japanese or Chinese) – sound effects are added later. The image must not contain a single written character anywhere. Signs, screens, clock faces, displays, packaging and documents are blank or show only abstract marks.';

/** Colour and no-text rules that end every image prompt. */
function imageRules(p: Project): string {
  return `${p.story.palette === 'color' ? COLOR_RULE : BW_RULE} ${NO_TEXT_RULE}`;
}

/** Reference image numbers (1-based) of the style references, if any. */
export interface StyleRefs {
  from: number;
  count: number;
}

function styleRule(style: StyleRefs | null): string {
  if (!style?.count) return '';
  const which = style.count === 1 ? `Reference image ${style.from}` : `Reference images ${style.from}–${style.from + style.count - 1}`;
  return `${which} only show the desired drawing style: copy their line weight, shading and level of detail, but none of their content – never take a character, face, hairstyle, outfit, object or layout detail from them.`;
}

/** Style references to send along with an image job (max. 3). */
export function styleRefImages(p: Project): ImageRef[] {
  return p.story.styleRefs.slice(0, 3);
}

export function characterSheetPrompt(p: Project, c: Character, look: CharacterLook, baseRef: number | null, style: StyleRefs | null): string {
  const variant = look.variant
    ? `This is the "${look.variant.name}" version of the character.${baseRef ? ` Reference image ${baseRef} shows the same character in their base look: keep their identity (face, eyes, distinguishing marks) recognisable and change only what the description below says. Redraw every view – including all four head close-ups – for this version (age, hairstyle, outfit); do not copy any part of the reference unchanged.` : ''}`
    : '';
  return `Character reference sheet (model sheet) for ${comicKind(p)}.
Art style: ${p.story.artStyle}.
Character: ${c.name}. ${variant}
Appearance: ${look.appearance}. Outfit: ${look.outfit}. Personality (show it in the expressions): ${c.personality}.
Layout: a full-body turnaround with front view, three-quarter view, side profile and back view standing side by side, plus a row of exactly four head close-ups with different expressions (neutral, happy, angry, surprised). Plain white background with no scenery and neutral, even light (scene colour moods from the art style do not apply to the sheet). Each view appears exactly once. Identical proportions, face and outfit in every view.
The sheet contains drawings only – do not write the character's name or any description, notes or labels on it.
${styleRule(style)}
${imageRules(p)}`;
}

export function sheetRefinePrompt(p: Project, instruction: string): string {
  return `Edit this character reference sheet (image 1): ${instruction}.
Keep everything else exactly the same – same character identity in every view and every head close-up, same layout, same art style. ${imageRules(p)}`;
}

export function worldImagePrompt(p: Project, w: WorldEntry, look: WorldLook, baseRef: number | null, style: StyleRefs | null): string {
  const subject =
    w.kind === 'location'
      ? 'Background / establishing reference illustration of this location, no people. One single continuous illustration showing one coherent view – no panel grid, no split or side-by-side views, no border or frame'
      : w.kind === 'creature'
        ? 'Creature reference sheet with front and side view on white background'
        : w.kind === 'people'
          ? 'Reference sheet of typical members of this people (front and side view, a few different individuals) on white background'
          : w.kind === 'object' || w.kind === 'item'
            ? 'Object reference sheet of ONE single object from several angles on white background – the identical object with the same design in every view, plus close-ups of its important details'
            : 'Concept illustration';
  const variant = look.variant
    ? `This is the "${look.variant.name}" version.${baseRef ? ` Reference image ${baseRef} shows the base version: keep its overall design, shape and proportions and change only what the description of this version says.` : ''}
Description of this version: ${look.visual}.`
    : w.visual
      ? `Visual details: ${w.visual}.`
      : '';
  return `${subject} for ${comicKind(p)}.
Art style: ${p.story.artStyle}.
${w.name}: ${w.description}. ${variant}
${styleRule(style)}
${imageRules(p)}`;
}

export interface PanelRefs {
  characters: { c: Character; look: CharacterLook; refIndex: number | null }[];
  world: { w: WorldEntry; look: WorldLook; refIndex: number | null }[];
  continuityIndex: number | null;
  style: StyleRefs | null;
  bubbleArea: string | null;
}

export function panelPrompt(p: Project, panel: Panel, refs: PanelRefs): string {
  const shot = SHOTS.find((s) => s.id === panel.shot)?.en ?? panel.shot;
  const chars = refs.characters
    .map(
      ({ look, refIndex }) =>
        `- ${look.name}${refIndex ? ` (must match reference image ${refIndex} exactly: face, hairstyle, proportions, outfit)` : ''}: ${look.appearance}. Outfit: ${look.outfit}.`,
    )
    .join('\n');
  const world = refs.world
    .map(({ w, look, refIndex }) => {
      const parent = w.parentId ? p.world.find((x) => x.id === w.parentId) : undefined;
      const where = parent ? ` (located in: ${parent.name})` : '';
      return `- ${look.name}${where}${refIndex ? ` (see reference image ${refIndex}, keep its design exactly)` : ''}: ${look.visual}`;
    })
    .join('\n');
  return `A single panel of ${comicKind(p)}: exactly one continuous image with one camera view – no panel grid, no split screen, no side-by-side or triptych sections, no vertical dividing lines, no inset frames, no borders. The scene spreads naturally across the full width and height of the requested format.
Art style: ${p.story.artStyle}.
Camera: ${shot}.
${focusRule(p, panel)}
Scene: ${panel.description} ${speakingRule(p, panel)}
${chars ? `Characters in this panel:\n${chars}` : 'No main characters in this panel.'}
${world ? `Setting / objects:\n${world}` : ''}
${refs.continuityIndex ? `Reference image ${refs.continuityIndex} is the previous panel of the same scene: keep lighting, colour mood and outfits continuous, but use a new composition as described and do not copy its background details.` : ''}
${refs.bubbleArea ? `Keep the ${refs.bubbleArea} of the picture visually calm (simple background, no faces or important details there) so speech bubbles can be placed on top later – but still draw the scene through that area: no empty white band, border or frame inside the image.` : ''}
${styleRule(refs.style)}
${imageRules(p)}`;
}

/** How the image model wants its prompt: Nano Banana reads long briefs, FLUX 3 Klein (local) short literal ones. */
export type PromptFlavor = 'nano' | 'klein';

/** FLUX 3 Klein names its references `<ref_image_0>`, `<ref_image_1>`, … instead of "reference image 1". */
export function kleinRefTags(prompt: string): string {
  return prompt.replace(/\b(?:reference )?images? (\d+)(?:\s*[–-]\s*(\d+))?\b/gi, (_m, a: string, b?: string) => {
    const from = Number(a);
    const to = b ? Number(b) : from;
    return Array.from({ length: Math.max(1, to - from + 1) }, (_, i) => `<ref_image_${from + i - 1}>`).join(', ');
  });
}

/** Drops the sentences of an art style that describe people (faces, eyes, hair …). */
function withoutPeople(style: string): string {
  const kept = style.split(/(?<=[.!?])\s+/).filter((x) => !/\b(faces?|eyes?|eyelash|lash|nose|hair|skin|characters?|figures?)\b/i.test(x));
  return kept.join(' ') || 'Crisp clean lineart, flat cel shading with hard-edged shadow shapes, smooth colour areas, few details.';
}

/**
 * Panel prompt for FLUX 3 Klein. It runs at CFG 1 and draws every sentence literally, so the prompt is short,
 * starts with the scene and leaves out general mood text (that put speed lines and snow into calm autumn panels).
 */
export function kleinPanelPrompt(p: Project, panel: Panel, refs: PanelRefs): string {
  const tag = (n: number) => `<ref_image_${n - 1}>`;
  const shot = SHOTS.find((s) => s.id === panel.shot)?.en ?? panel.shot;
  const lines = [`A single panel of ${comicKind(p)}. Camera: ${shot}.`, `${panel.description.trim()} ${speakingRule(p, panel)}`.trim()];
  for (const { c, look, refIndex } of refs.characters) {
    lines.push(
      refIndex
        ? `${c.name} is exactly the character from ${tag(refIndex)}: same face, eyes, hair, proportions and outfit. ${look.appearance}`
        : `${c.name}: ${look.appearance}. Outfit: ${look.outfit}.`,
    );
  }
  for (const { look, refIndex } of refs.world) {
    lines.push(refIndex ? `${look.name} looks exactly like in ${tag(refIndex)}.` : `${look.name}: ${look.visual}`);
  }
  if (refs.continuityIndex) lines.push(`Keep the lighting and colour mood of ${tag(refs.continuityIndex)}, but use a new composition and a new background.`);
  if (refs.style?.count) {
    const which = Array.from({ length: refs.style.count }, (_, i) => tag(refs.style!.from + i)).join(', ');
    lines.push(`Draw everything in exactly the art style of ${which}: same lineart, same way of drawing eyes and faces, same shading and colouring. Take only the drawing style, none of the people, objects or setting.`);
  }
  const style = (p.story.localArtStyle ?? '').trim() || p.story.artStyle;
  // Pictures of things and places: a style that describes faces and eyes made Klein draw eyes into them.
  const noPeople = !refs.characters.length && ['detail', 'establishing'].includes(panel.shot);
  lines.push(`Art style: ${noPeople ? withoutPeople(style) : style}`);
  if (p.story.format === 'webtoon') {
    lines.push(
      WIDE_SHOTS.includes(panel.shot)
        ? 'Background: simplified anime background painting with a few large clear shapes and smooth colour areas.'
        : 'Background: simple and softly painted – a smooth colour gradient with two or three soft light shapes in the colours of the place, nothing else.',
    );
  }
  lines.push(p.story.palette === 'color' ? COLOR_RULE : BW_RULE);
  lines.push('One continuous picture filling the whole canvas, no frame. No text or letters anywhere.');
  return lines.join('\n');
}

/**
 * Character sheet for FLUX 3 Klein: starts with the body description, because the long sheet prompt (project art
 * style with places and moods) put scenery and speed lines behind the figures, and a variant's base sheet pulled
 * grown-up versions back to child proportions.
 */
export function kleinSheetPrompt(p: Project, c: Character, look: CharacterLook, baseRef: number | null): string {
  const lines = [
    `Character model sheet for ${comicKind(p)} on a plain pure white background.`,
    `The character: ${look.appearance} Outfit: ${look.outfit}`,
    'Top row: four full-body views standing side by side – front, three-quarter, side profile, back. Bottom row: four head close-ups – neutral, happy, angry, surprised. The same face, hairstyle, proportions and outfit in every view.',
  ];
  if (look.variant && baseRef) {
    lines.push(
      `<ref_image_${baseRef - 1}> shows the same person in another version. Take only the hair colour, eye colour, skin tone and drawing style from it; age, height, body proportions, hairstyle and outfit are new and follow the description above.`,
    );
  }
  lines.push(`Art style: ${(p.story.localArtStyle ?? '').trim() || p.story.artStyle}`);
  lines.push(p.story.palette === 'color' ? COLOR_RULE : BW_RULE);
  lines.push('Only the drawings on empty white paper. No text or letters anywhere.');
  return lines.join('\n');
}

/**
 * World reference image for FLUX 3 Klein. Without the long art style (it describes characters, so Klein put
 * people into empty forges) and without the story description (who works there invites figures too).
 */
export function kleinWorldPrompt(p: Project, w: WorldEntry, look: WorldLook, baseRef: number | null): string {
  const visual = look.visual.trim() || w.description;
  const subject =
    w.kind === 'location'
      ? `Background art of an empty place for ${comicKind(p)}, one single continuous view filling the whole canvas: ${visual}`
      : w.kind === 'creature'
        ? // One view only: asked for two, Klein merges them into a two-headed animal.
          `One single creature for ${comicKind(p)}, full body, three-quarter view from the front, standing alone in the middle of a plain white background: ${visual}`
        : w.kind === 'people'
          ? `Reference sheet for ${comicKind(p)}, front and side view on a plain white background: ${visual}`
          : `One single object for ${comicKind(p)}, shown large in clear side view on a plain white background, the object alone: ${visual}`;
  const lines = [subject];
  if (look.variant && baseRef) lines.push(`Keep the design, shape and proportions of <ref_image_${baseRef - 1}>; change only what this description says.`);
  lines.push('Art style: polished anime background art – crisp clean lineart, flat cel shading with hard-edged shadow shapes, smooth colour areas, few details.');
  lines.push(p.story.palette === 'color' ? COLOR_RULE : BW_RULE);
  lines.push('No text or letters anywhere.');
  return lines.join('\n');
}

/**
 * Rough pencil layout sketch for a panel (cheap text-to-image model, no references):
 * only composition, camera and poses matter, so characters are reduced to a short visual cue.
 */
export function panelSketchPrompt(p: Project, panel: Panel): string {
  const shot = SHOTS.find((s) => s.id === panel.shot)?.en ?? panel.shot;
  const cue = (text: string) => text.split(/(?<=[.;])\s/)[0].slice(0, 160);
  const who = panel.characterIds
    .map((id) => p.characters.find((c) => c.id === id))
    .filter((c): c is Character => Boolean(c))
    .map((c) => `${c.name.replace(/[#\d]+/g, '').replace(/[()]/g, '').trim() || 'a person'}: ${cue(characterLook(c, panel.variantIds?.[c.id]).appearance)}`)
    .join('; ');
  return `Rough pencil storyboard sketch of one comic panel: loose grey graphite lines on plain white paper, simple shapes, quick gestural figures, no colour, no shading detail, no finished rendering. One single image, no panel borders, no text or letters.
Camera: ${shot}.
Scene: ${panel.description}
${who ? `People: ${who}.` : 'No people unless the scene mentions them.'}`;
}

/** Webtoon panels: one clear focus; only wide shots show the place in detail. */
/**
 * Names the characters who speak in this panel, so they are drawn with an open mouth: the reference sheets show
 * closed mouths, and a closed mouth next to a speech bubble looks wrong. Skipped when the text already says something
 * about the mouth or the speaker is seen from behind.
 */
function speakingRule(p: Project, panel: Panel): string {
  if (/\b(mouth|lips|from behind|back view)\b/i.test(panel.description)) return '';
  const lines = panel.characterIds.flatMap((id) => {
    const said = panel.dialogue.filter((d) => d.speakerId === id && (d.kind === 'speech' || d.kind === 'shout') && d.text.trim());
    const name = p.characters.find((c) => c.id === id)?.name;
    if (!said.length || !name) return [];
    return said.some((d) => d.kind === 'shout')
      ? `${name} is shouting: mouth wide open.`
      : `${name} is speaking: lips parted, mouth open in the middle of a word.`;
  });
  return lines.join(' ');
}

function focusRule(p: Project, panel: Panel): string {
  if (p.story.format !== 'webtoon') return '';
  return WIDE_SHOTS.includes(panel.shot)
    ? 'Composition: one clear focal point. The place may be shown, but simplified like an anime background painting: a few large, clear shapes, no clutter and no small props or textures, in the lighting and mood of the place.'
    : 'Composition: one clear focal subject fills the frame, drawn like a panel of an action webtoon. The background is a simple, softly painted suggestion of the place – a warm or cool colour gradient and two or three large, soft shapes of light and colour (e.g. the glow of a fire, the bright shape of a window) – one continuous background behind the subject across the entire picture. Little detail: furniture, props and textures only when the scene description makes them the subject; set dressing listed in the description becomes one or two soft hints. Keep the lighting, colour mood and darkness of the place.';
}

/** Shots that show the surroundings; only these get the location reference image. */
export const WIDE_SHOTS = ['establishing', 'full', 'high-angle'];

export function panelRefinePrompt(p: Project, instruction: string, refs: PanelRefs): string {
  const chars = refs.characters
    .filter((x) => x.refIndex)
    .map(({ look, refIndex }) => `${look.name} must match reference image ${refIndex}`)
    .join('; ');
  return `Edit image 1 (a comic panel): ${instruction}.
Keep the composition, art style and everything not mentioned unchanged. ${chars ? `${chars}.` : ''}
${styleRule(refs.style)}
${imageRules(p)}`;
}

// ---------------------------------------------------------------- Rewriting user texts for the image model

export const PROMPT_WRITER_SYSTEM = `You prepare texts for an image model that draws comic panels. The author writes casually, in any language, and often says what is wrong instead of what they want to see. The image model takes every sentence literally, knows nothing about the story and cannot work out intentions.

Write what the finished picture shows:
- English, present tense, short concrete sentences. Only visible things: who, where, pose, hands, objects, light, colours.
- State the wanted result, never the problem and never what is absent: "The flask is upside down, its open neck points at the spoon", not "the bottle is held wrong"; "closed mouth, corners turned down", not "she must not smile".
- Spell out emotions as facial features: eyebrows, eyes, mouth, tears, posture. Take the mood from the dialogue if the author does not name it.
- Work out how things physically work: which hand holds what, which way an opening points, where the liquid goes.
- Keep every fact, name, colour and object the author gives. Add only what is needed to make the picture unambiguous; invent no new people, objects or events.
- Dialogue and sound effects are lettered later: never put text, letters or speech bubbles into the picture.
- Keep it short: at most about 100 words, fewer for a simple picture. Every extra detail is one more thing the image model can get wrong.
- First decide whether a rewrite is needed. If the text already is English and says concretely what is visible, it was written for the image model and tested: answer {"unchanged": true}, even if you could phrase it better.

Answer with the requested JSON object (or {"unchanged": true}) only.`;

/** Panel context and task for a new panel image or sketch. */
export function panelRewritePrompt(p: Project, panel: Panel): string {
  return `The author's panel:
${panelText(p, panel, 0)}

Rewrite the text after "Image:" for the image model. Dialogue and SFX are only context for mood and action.
JSON: {"description": "..."}`;
}

export function characterRewritePrompt(look: CharacterLook): string {
  return `The author's character "${look.name}":
Appearance: ${look.appearance}
Outfit: ${look.outfit || '–'}

Rewrite both texts for a character reference sheet with several views and expressions, so describe the person only: no pose, no facial expression, no background.
JSON: {"appearance": "...", "outfit": "..."}`;
}

export function worldRewritePrompt(w: WorldEntry, look: WorldLook): string {
  return `The author's world entry "${look.name}" (${w.kind}):
${look.visual}

Rewrite the text for a reference image of it: only its visible design, materials, colours and light${w.kind === 'location' ? ', without people' : ''}.
JSON: {"visual": "..."}`;
}

/** `context`: the panel or character text the picture was made from. The picture itself is attached when possible. */
export function refineRewritePrompt(instruction: string, context: string): string {
  return `The author wants to change the existing picture (attached, if you can see one).

What the author says about it:
"""
${instruction}
"""

Background, the text the picture was made from (the author's words above win where they differ; ignore the task and JSON format in it):
<background>
${context}
</background>

Look at the picture, work out what bothers the author, and write an edit instruction for the image model. Start with "Change only ...", name the part of the picture, then describe in one to four sentences exactly how that part looks afterwards. If something has to go, say what is seen in its place.
JSON: {"instruction": "..."}`;
}

// ---------------------------------------------------------------- Diff for the impact check

interface PanelSnap {
  id: string;
  description: string;
  shot: string;
  characterIds: string[];
  worldIds: string[];
  /** Only present when set, so baselines from before v3 still compare equal. */
  variantIds?: Record<string, string>;
  dialogue: { speakerId: string | null; kind: string; text: string; system?: Dialogue['system'] }[];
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
      ...(Object.keys(pn.variantIds ?? {}).length ? { variantIds: { ...pn.variantIds } } : {}),
      dialogue: pn.dialogue.map((d: Dialogue) => ({ speakerId: d.speakerId, kind: d.kind, text: d.text, ...(d.chain ? { chain: true } : {}), ...(d.system ? { system: d.system } : {}) })),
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
