/**
 * MCP server (Streamable HTTP, stateless) at `/mcp`.
 *
 * Lets an MCP client such as Claude Code read and edit the project and generate images.
 * Every change goes through the same storage as the app, so an open app updates live.
 *
 *   claude mcp add --transport http manga-studio http://localhost:5173/mcp
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import * as z from 'zod';
import type { Chapter, Character, ImageRef, Page, Panel, Project, Variant, WorldEntry } from '../src/types.ts';
import { DIALOGUE_KINDS, SHOTS, STRIP_ASPECTS, WORLD_KINDS, newArc, newChapter, newCharacter, newVariant, newWorldEntry, uid } from '../src/types.ts';
import { cleanDialogue, cleanIds, cleanShot, cleanVariantIds, panelFromRaw, type RawPanel } from '../src/lib/sanitize.ts';
import { allImages, createsCycle, markVisualChange, needsImage, removeArc, removeCharacter, removeStatusSnapshot, removeVariant, removeWorldEntry } from '../src/lib/projectOps.ts';
import { LAYOUTS, layoutsFor } from '../src/lib/layouts.ts';
import { cleanStrip, stripOf } from '../src/lib/strip.ts';
import { findPanel } from '../src/lib/imageJobs.ts';
import type { GenerateRequest } from '../src/lib/llmTypes.ts';
import { generateImages } from './generate.ts';
import { getProject, mutateProject, readImageFile, requireProject, sniffImageType } from './storage.ts';

const SOURCE = 'mcp';

const INSTRUCTIONS = `Manga Studio holds ONE manga/webtoon project: a story bible (incl. art style, colour palette and style
reference images), arcs, characters, world entries (${WORLD_KINDS.map((k) => k.id).join(', ')}; optionally nested via parentId)
and chapters (assigned to arcs) made of pages → panels → dialogue.

How to work with it:
- Start with get_overview to see IDs and the current state. Use get_chapter / get_character / get_world_entry for details.
- Write all story content (descriptions, dialogue, summaries, character fields) in the project's story language
  (story.language). Enum values and IDs stay as given.
- Character appearance must be concrete and visual (hair, face, build, distinctive marks) – it drives the character sheet,
  which is the consistency reference for every panel. Generate a sheet with generate_character_sheet, inspect it with
  view_image and pick the best one with select_image before generating panels.
- Variants: characters (ages, outfits, forms) and visual world entries (e.g. potion grades) can have variants with their own
  appearance and reference image (create_variant; generate with variantId – the base image is used as reference so the design
  stays consistent). Panels pick a variant per character/world entry via variantIds.
- Status windows: characters have status snapshots (set_status: grouped fields; hidden fields only show in the "full" view).
  A dialogue of kind "system" is a game-UI window drawn by the app: title + text lines, optionally a status snapshot.
- Format (story.format): "webtoon" = each chapter is one vertical scroll strip; its pages are sections of the strip, page
  layouts are ignored and every panel has a "strip" setting (aspect = panel shape and image ratio, gap = white space above
  it for pacing and speech bubbles, slantTop/slantBottom, fullWidth). "pages" = printed-style pages with layoutId.
- Palette (story.palette): "bw" = black and white (colours in descriptions are ignored), "color" = full colour (name
  concrete colours for hair, eyes, outfits and places).
- Layout sketches: before generating real panel images, generate_panel_sketches makes cheap rough pencil sketches
  (≈ $0.006 each) to check composition, camera and poses. Fix descriptions until the sketches read right. Sketches are
  never sent to the image model – only the corrected descriptions are.
- Panels: 1–3 characters each, describe only what is visible. Never put text into image descriptions – dialogue, SFX and
  system windows are rendered by the app. Shots: ${SHOTS.map((s) => s.id).join(', ')}.
- Image backends (settings.imageBackend, override per call with backend): "fal" = Nano Banana, costs real money
  (≈ $0.08 per image at 1K) – generate one image unless asked otherwise. "comfyui" = local FLUX 3 Klein, free and fast,
  but it draws every word literally: it gets a short prompt with story.localArtStyle (keep that free of mood phrases).
  Local images carry "FLUX 3 Klein (local, seed …)" in their note.
- The user may have the app open at the same time; your changes appear there live.`;

// ---------------------------------------------------------------- helpers

const text = (value: unknown): CallToolResult => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }],
});

class ToolError extends Error {}

function chapterOf(p: Project, chapterId: string): Chapter {
  const ch = p.chapters.find((c) => c.id === chapterId);
  if (!ch) throw new ToolError(`Chapter ${chapterId} not found.`);
  return ch;
}
function characterOf(p: Project, id: string): Character {
  const c = p.characters.find((x) => x.id === id);
  if (!c) throw new ToolError(`Character ${id} not found.`);
  return c;
}
function worldOf(p: Project, id: string): WorldEntry {
  const w = p.world.find((x) => x.id === id);
  if (!w) throw new ToolError(`World entry ${id} not found.`);
  return w;
}
/** Character or world entry that owns variants. */
function ownerOf(p: Project, id: string): Character | WorldEntry {
  const o = p.characters.find((x) => x.id === id) ?? p.world.find((x) => x.id === id);
  if (!o) throw new ToolError(`No character or world entry with ID ${id}.`);
  return o;
}
function variantOf(owner: Character | WorldEntry, variantId: string): Variant {
  const v = owner.variants.find((x) => x.id === variantId);
  if (!v) throw new ToolError(`Variant ${variantId} not found on ${owner.name}.`);
  return v;
}
function checkParent(p: Project, id: string, parentId: string | null | undefined) {
  if (!parentId) return;
  worldOf(p, parentId);
  if (createsCycle(p, id, parentId)) throw new ToolError('That parent would create a cycle.');
}
function checkArc(p: Project, arcId: string | null | undefined) {
  if (arcId && !p.arcs.some((a) => a.id === arcId)) throw new ToolError(`Arc ${arcId} not found.`);
}

const imageSummary = (imgs: ImageRef[]) => imgs.map((i) => ({ id: i.id, note: i.note, createdAt: new Date(i.createdAt).toISOString() }));

const variantView = (v: Variant) => ({ ...v, images: imageSummary(v.images), mainImageId: v.canonicalImageId ?? null, canonicalImageId: undefined });

function panelView(pn: Panel) {
  return {
    id: pn.id,
    description: pn.description,
    shot: pn.shot,
    characterIds: pn.characterIds,
    worldIds: pn.worldIds,
    variantIds: pn.variantIds,
    dialogue: pn.dialogue.map((d) => ({ id: d.id, speakerId: d.speakerId, kind: d.kind, text: d.text, ...(d.pos ? { pos: d.pos } : {}), ...(d.chain ? { chain: true } : {}), ...(d.system ? { system: d.system } : {}) })),
    sfx: pn.sfx,
    ...(pn.strip ? { strip: pn.strip } : {}),
    ...(pn.fill ? { fill: pn.fill } : {}),
    useContinuity: pn.useContinuity,
    selectedImageId: pn.selectedImageId ?? null,
    imageIds: pn.images.map((i) => i.id),
    imageStale: Boolean(pn.imageStale),
    ...(pn.speakerPos ? { speakerPos: pn.speakerPos } : {}),
    sketchImageId: pn.sketch?.id ?? null,
    sketchStale: Boolean(pn.sketchStale),
  };
}

function pageView(pg: Page, index: number) {
  return { id: pg.id, number: index + 1, layoutId: pg.layoutId, notes: pg.notes, panels: pg.panels.map(panelView) };
}

function pickLayout(layoutId: string | undefined, count: number): string {
  const l = layoutId && LAYOUTS.find((x) => x.id === layoutId);
  if (l && l.panels.length === count) return l.id;
  return layoutsFor(count)[0].id;
}

function buildPage(p: Project, raw: { notes?: string; layoutId?: string; panels: RawPanel[] }): Page {
  const panels = raw.panels.map((r) => panelFromRaw(p, r));
  return { id: uid(), notes: raw.notes ?? '', layoutId: pickLayout(raw.layoutId, panels.length), panels };
}

/** Only include fields that were actually passed. */
function defined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

async function imageContent(id: string): Promise<CallToolResult['content'][number] | null> {
  const bytes = await readImageFile(id);
  if (!bytes) return null;
  return { type: 'image', data: bytes.toString('base64'), mimeType: sniffImageType(bytes) };
}

async function generate(req: GenerateRequest, preview: boolean): Promise<CallToolResult> {
  const r = await generateImages({ rewrite: false, ...req, locale: 'en' }, SOURCE);
  const content: CallToolResult['content'] = [
    { type: 'text', text: JSON.stringify({ images: imageSummary(r.images), costUsd: Number(r.cost.toFixed(3)) }, null, 2) },
  ];
  if (preview) {
    for (const img of r.images) {
      const c = await imageContent(img.id);
      if (c) content.push(c);
    }
  }
  return { content };
}

// ---------------------------------------------------------------- schemas

const shotIds = SHOTS.map((s) => s.id) as [string, ...string[]];
const dialogueKinds = DIALOGUE_KINDS.map((k) => k.id) as [string, ...string[]];
const worldKinds = WORLD_KINDS.map((k) => k.id) as [string, ...string[]];

const dialogueInput = z.object({
  speakerId: z.string().nullable().optional().describe('Character ID; null/omitted for narration and system windows'),
  kind: z.enum(dialogueKinds).optional().describe(dialogueKinds.join(' | ')),
  text: z.string().describe('One natural sentence or thought, max. ~25 words per bubble. For "system": the window lines, separated by \\n'),
  chain: z
    .boolean()
    .optional()
    .describe('Joined to the previous bubble (same speaker and kind): split a longer sentence or thought over two connected bubbles'),
  title: z.string().optional().describe('kind "system" only: window header, e.g. STATUS, NEW SKILL, QUEST'),
  style: z.enum(['light', 'dark']).optional().describe('kind "system" only: light (default) or dark semi-transparent window'),
  status: z
    .object({ characterId: z.string(), snapshotId: z.string(), full: z.boolean().default(false).describe('Also show hidden fields') })
    .optional()
    .describe('kind "system" only: show this status snapshot in the window'),
});

const panelFields = {
  description: z.string().describe('What is visible in the panel (no text/lettering)'),
  shot: z.enum(shotIds).optional(),
  characterIds: z.array(z.string()).optional().describe('1–3 character IDs in frame'),
  worldIds: z.array(z.string()).optional().describe('Location/world entry IDs'),
  variantIds: z.record(z.string(), z.string()).optional().describe('Character/world entry ID → variant ID shown in this panel'),
  dialogue: z.array(dialogueInput).optional(),
  sfx: z.string().optional().describe('Sound effect, rendered by the app'),
  strip: z
    .object({
      aspect: z.enum(STRIP_ASPECTS).optional().describe('Panel shape (width:height), also the image aspect ratio. Default 4:3'),
      gap: z.number().int().min(0).max(3).optional().describe('White space above: 0 tight (action), 1 normal, 2 beat / bubble space, 3 scene change'),
      slantTop: z.number().min(-1).max(1).optional().describe('Slant of the top edge, positive rises to the right'),
      slantBottom: z.number().min(-1).max(1).optional(),
      fullWidth: z.boolean().optional().describe('Edge to edge instead of with side margins'),
      overlay: z.enum(['left', 'right']).optional().describe('Small panel laid over the lower left/right corner of the previous panel (reaction shots, inserts)'),
    })
    .optional()
    .describe('Webtoon format only: size and spacing of the panel in the vertical strip'),
  fill: z
    .enum(['black', 'white', 'impact', 'structure', 'none'])
    .optional()
    .describe('Solid panel drawn by the app instead of an image: black/white transition, impact = black with a white flash, structure = black with faint geometric lines. "none" = normal image panel'),
};
const panelInput = z.object(panelFields);

const pageInput = z.object({
  notes: z.string().optional().describe('Purpose of the page'),
  layoutId: z
    .string()
    .optional()
    .describe(
      'Layout ID matching the panel count (see get_overview.layouts); auto-picked if omitted. Prefer large full-width panels: "*-rows", "*-slant" (slanted dividers), "*-hero", "1-bleed" (full-page bleed). insetPanels are small detail shots drawn on top of the panel before them.',
    ),
  panels: z.array(panelInput).min(1).max(7),
});

const characterFields = {
  name: z.string().optional(),
  role: z.string().optional(),
  appearance: z.string().optional().describe('Concrete visual description – drives the character sheet'),
  outfit: z.string().optional(),
  personality: z.string().optional(),
  backstory: z.string().optional(),
  notes: z.string().optional(),
};

const worldFields = {
  kind: z.enum(worldKinds).optional(),
  name: z.string().optional(),
  description: z.string().optional(),
  visual: z.string().optional().describe('What it looks like – used for image prompts'),
  parentId: z.string().nullable().optional().describe('World entry this one belongs to / lies in (null = top level)'),
};

const variantFields = {
  name: z.string().optional().describe('e.g. "Child (8–10)", "Low grade"'),
  appearance: z.string().optional().describe('Full visual description of this variant (empty = like the base)'),
  outfit: z.string().optional().describe('Characters only: outfit of this variant (empty = base outfit)'),
  notes: z.string().optional(),
};

const statusFieldInput = z.object({
  group: z.string().default('').describe('Section, e.g. "Levels", "Attributes", "Skills", "Unique"'),
  label: z.string(),
  value: z.string(),
  hidden: z.boolean().default(false).describe('Only visible in the full view (e.g. via unique sight)'),
});

const count = z.number().int().min(1).max(4).default(1).describe('Number of images to generate (each costs money)');
const preview = z.boolean().default(true).describe('Return the generated images so you can look at them');
const backend = z
  .enum(['fal', 'comfyui'])
  .optional()
  .describe('Overrides the image backend from the settings: fal = Nano Banana (paid), comfyui = local ComfyUI with FLUX 3 Klein (free, short literal prompts)');

// ---------------------------------------------------------------- server

function createServer(): McpServer {
  const server = new McpServer({ name: 'manga-studio', version: '0.1.0' }, { instructions: INSTRUCTIONS });

  // ---- overview & story
  server.registerTool(
    'get_overview',
    { description: 'Story bible, all characters, world entries and chapters with their IDs, plus available page layouts.', annotations: { readOnlyHint: true } },
    async () => {
      const { project: p, revision } = await getProject();
      if (!p) return text({ revision, project: null, hint: 'No project yet – any write creates one.' });
      return text({
        revision,
        story: { ...p.story, styleRefs: p.story.styleRefs.map((i) => i.id) },
        arcs: p.arcs,
        characters: p.characters.map((c) => ({
          id: c.id,
          name: c.name,
          role: c.role,
          sheets: c.sheets.length,
          mainSheetId: c.canonicalSheetId ?? null,
          variants: c.variants.map((v) => ({ id: v.id, name: v.name, mainImageId: v.canonicalImageId ?? null })),
          statuses: c.statuses.map((s) => ({ id: s.id, label: s.label })),
        })),
        world: p.world.map((w) => ({
          id: w.id,
          kind: w.kind,
          name: w.name,
          parentId: w.parentId,
          images: w.images.length,
          mainImageId: w.canonicalImageId ?? null,
          variants: w.variants.map((v) => ({ id: v.id, name: v.name, mainImageId: v.canonicalImageId ?? null })),
        })),
        chapters: p.chapters.map((ch, i) => {
          const panels = ch.pages.flatMap((pg) => pg.panels);
          return {
            id: ch.id,
            number: i + 1,
            title: ch.title,
            arcId: ch.arcId,
            timeframe: ch.timeframe,
            goal: ch.goal,
            hasSummary: Boolean(ch.summary.trim()),
            pages: ch.pages.length,
            panels: panels.length,
            panelsWithoutImage: panels.filter((pn) => needsImage(pn) && !pn.selectedImageId).length,
          };
        }),
        layouts: LAYOUTS.map((l) => ({
          id: l.id,
          panels: l.panels.length,
          ...(l.panels.some((x) => x.inset) ? { insetPanels: l.panels.flatMap((x, i) => (x.inset ? [i + 1] : [])) } : {}),
        })),
        costsUsd: Number(p.costs.reduce((n, c) => n + c.usd, 0).toFixed(2)),
      });
    },
  );

  server.registerTool(
    'update_story',
    {
      description: 'Update fields of the story bible. Only passed fields change.',
      inputSchema: {
        title: z.string().optional(),
        language: z.string().optional().describe('Language the story is written in, e.g. "German"'),
        premise: z.string().optional(),
        genre: z.string().optional(),
        tone: z.string().optional(),
        artStyle: z.string().optional().describe('Goes into every image prompt'),
        localArtStyle: z
          .string()
          .optional()
          .describe('Short, literal art style for the local FLUX 3 Klein backend (it draws every word, so no mood or "in action moments" phrases); empty = artStyle'),
        arcNotes: z.string().optional().describe('Rough story arc, turning points, ending'),
        format: z.enum(['webtoon', 'pages']).optional().describe('webtoon = vertical scroll strip per chapter, pages = printed-style pages'),
        palette: z.enum(['bw', 'color']).optional().describe('bw = black and white, color = full colour images'),
      },
    },
    async (args) => {
      const { project } = await mutateProject((d) => Object.assign(d.story, defined(args)), SOURCE);
      return text(project.story);
    },
  );

  // ---- characters
  server.registerTool(
    'get_character',
    { description: 'All fields of a character plus its sheet images.', inputSchema: { characterId: z.string() }, annotations: { readOnlyHint: true } },
    async ({ characterId }) => {
      const c = characterOf(await requireProject(), characterId);
      return text({ ...c, sheets: imageSummary(c.sheets), mainSheetId: c.canonicalSheetId ?? null, canonicalSheetId: undefined, variants: c.variants.map(variantView) });
    },
  );

  server.registerTool(
    'create_character',
    { description: 'Create a character. Returns its ID.', inputSchema: { ...characterFields, name: z.string() } },
    async (args) => {
      const id = uid();
      await mutateProject((d) => {
        d.characters.push(newCharacter({ ...defined(args), id }));
      }, SOURCE);
      return text({ id });
    },
  );

  server.registerTool(
    'update_character',
    { description: 'Update fields of a character. Only passed fields change.', inputSchema: { characterId: z.string(), ...characterFields } },
    async ({ characterId, ...fields }) => {
      const { project } = await mutateProject((d) => Object.assign(characterOf(d, characterId), defined(fields)), SOURCE);
      const c = characterOf(project, characterId);
      return text({ ...c, sheets: c.sheets.length, variants: c.variants.length, statuses: c.statuses.length });
    },
  );

  server.registerTool(
    'delete_character',
    { description: 'Delete a character and remove it from all panels (its dialogue becomes narration).', inputSchema: { characterId: z.string() }, annotations: { destructiveHint: true } },
    async ({ characterId }) => {
      await mutateProject((d) => {
        characterOf(d, characterId);
        removeCharacter(d as Project, characterId);
      }, SOURCE);
      return text('Deleted.');
    },
  );

  // ---- world
  server.registerTool(
    'get_world_entry',
    { description: 'All fields of a world entry plus its images.', inputSchema: { worldEntryId: z.string() }, annotations: { readOnlyHint: true } },
    async ({ worldEntryId }) => {
      const w = worldOf(await requireProject(), worldEntryId);
      return text({ ...w, images: imageSummary(w.images), mainImageId: w.canonicalImageId ?? null, canonicalImageId: undefined, variants: w.variants.map(variantView) });
    },
  );

  server.registerTool(
    'create_world_entry',
    { description: `Create a world entry (${worldKinds.join(', ')}). Returns its ID.`, inputSchema: { ...worldFields, kind: z.enum(worldKinds), name: z.string() } },
    async (args) => {
      const id = uid();
      await mutateProject((d) => {
        checkParent(d as Project, id, args.parentId);
        d.world.push(newWorldEntry({ ...(defined(args) as Partial<WorldEntry>), id }));
      }, SOURCE);
      return text({ id });
    },
  );

  server.registerTool(
    'update_world_entry',
    { description: 'Update fields of a world entry. Only passed fields change.', inputSchema: { worldEntryId: z.string(), ...worldFields } },
    async ({ worldEntryId, ...fields }) => {
      const { project } = await mutateProject((d) => {
        checkParent(d as Project, worldEntryId, fields.parentId);
        Object.assign(worldOf(d, worldEntryId), defined(fields));
      }, SOURCE);
      const w = worldOf(project, worldEntryId);
      return text({ ...w, images: w.images.length, variants: w.variants.length });
    },
  );

  server.registerTool(
    'delete_world_entry',
    { description: 'Delete a world entry and remove it from all panels.', inputSchema: { worldEntryId: z.string() }, annotations: { destructiveHint: true } },
    async ({ worldEntryId }) => {
      await mutateProject((d) => {
        worldOf(d, worldEntryId);
        removeWorldEntry(d as Project, worldEntryId);
      }, SOURCE);
      return text('Deleted.');
    },
  );

  // ---- chapters
  server.registerTool(
    'get_chapter',
    { description: 'A chapter with goal, summary and the full storyboard (pages → panels → dialogue) including all IDs.', inputSchema: { chapterId: z.string() }, annotations: { readOnlyHint: true } },
    async ({ chapterId }) => {
      const p = await requireProject();
      const ch = chapterOf(p, chapterId);
      return text({ id: ch.id, number: p.chapters.indexOf(ch) + 1, title: ch.title, arcId: ch.arcId, timeframe: ch.timeframe, goal: ch.goal, summary: ch.summary, pages: ch.pages.map(pageView) });
    },
  );

  server.registerTool(
    'create_chapter',
    {
      description: 'Create a chapter (empty storyboard). Returns its ID.',
      inputSchema: {
        title: z.string(),
        goal: z.string().optional().describe('What should happen in this chapter (bullet points are fine)'),
        arcId: z.string().nullable().optional(),
        timeframe: z.string().optional().describe('In-story time, e.g. "Age 8"'),
        afterChapterId: z.string().optional().describe('Insert after this chapter; default: at the end'),
      },
    },
    async ({ title, goal, arcId, timeframe, afterChapterId }) => {
      const id = uid();
      await mutateProject((d) => {
        checkArc(d as Project, arcId);
        const ch: Chapter = newChapter({ id, title, goal: goal ?? '', arcId: arcId ?? null, timeframe: timeframe ?? '' });
        const at = afterChapterId ? d.chapters.findIndex((c) => c.id === afterChapterId) + 1 : d.chapters.length;
        d.chapters.splice(at > 0 ? at : d.chapters.length, 0, ch);
      }, SOURCE);
      return text({ id });
    },
  );

  server.registerTool(
    'update_chapter',
    {
      description: 'Update title, goal, summary, arc or time of a chapter. The summary is continuity context for later chapters.',
      inputSchema: {
        chapterId: z.string(),
        title: z.string().optional(),
        goal: z.string().optional(),
        summary: z.string().optional(),
        arcId: z.string().nullable().optional(),
        timeframe: z.string().optional(),
      },
    },
    async ({ chapterId, ...fields }) => {
      await mutateProject((d) => {
        checkArc(d as Project, fields.arcId);
        Object.assign(chapterOf(d, chapterId), defined(fields));
      }, SOURCE);
      return text('Updated.');
    },
  );

  server.registerTool(
    'delete_chapter',
    { description: 'Delete a chapter including all its pages.', inputSchema: { chapterId: z.string() }, annotations: { destructiveHint: true } },
    async ({ chapterId }) => {
      await mutateProject((d) => {
        chapterOf(d, chapterId);
        d.chapters = d.chapters.filter((c) => c.id !== chapterId);
      }, SOURCE);
      return text('Deleted.');
    },
  );

  // ---- pages & panels
  server.registerTool(
    'write_pages',
    {
      description:
        'Write storyboard pages for a chapter. mode "replace" replaces all pages (existing images are lost), "append" adds pages at the end. Returns the new page and panel IDs.',
      inputSchema: { chapterId: z.string(), mode: z.enum(['replace', 'append']), pages: z.array(pageInput).min(1) },
    },
    async ({ chapterId, mode, pages }) => {
      const { result } = await mutateProject((d) => {
        const ch = chapterOf(d, chapterId);
        const built = pages.map((pg) => buildPage(d as Project, pg));
        ch.pages = mode === 'replace' ? built : [...ch.pages, ...built];
        return built.map((pg) => ({ pageId: pg.id, layoutId: pg.layoutId, panelIds: pg.panels.map((pn) => pn.id) }));
      }, SOURCE);
      return text({ pages: result });
    },
  );

  server.registerTool(
    'update_page',
    { description: 'Change notes or layout of a page.', inputSchema: { chapterId: z.string(), pageId: z.string(), notes: z.string().optional(), layoutId: z.string().optional() } },
    async ({ chapterId, pageId, notes, layoutId }) => {
      await mutateProject((d) => {
        const pg = chapterOf(d, chapterId).pages.find((x) => x.id === pageId);
        if (!pg) throw new ToolError(`Page ${pageId} not found.`);
        if (notes !== undefined) pg.notes = notes;
        if (layoutId !== undefined) {
          const l = LAYOUTS.find((x) => x.id === layoutId);
          if (!l || l.panels.length !== pg.panels.length) throw new ToolError(`Layout ${layoutId} does not fit ${pg.panels.length} panels.`);
          pg.layoutId = layoutId;
        }
      }, SOURCE);
      return text('Updated.');
    },
  );

  server.registerTool(
    'delete_page',
    { description: 'Delete a page from a chapter.', inputSchema: { chapterId: z.string(), pageId: z.string() }, annotations: { destructiveHint: true } },
    async ({ chapterId, pageId }) => {
      await mutateProject((d) => {
        const ch = chapterOf(d, chapterId);
        if (!ch.pages.some((x) => x.id === pageId)) throw new ToolError(`Page ${pageId} not found.`);
        ch.pages = ch.pages.filter((x) => x.id !== pageId);
      }, SOURCE);
      return text('Deleted.');
    },
  );

  server.registerTool(
    'update_panel',
    {
      description:
        'Update a panel. Only passed fields change; "dialogue" replaces all dialogue of the panel. If the panel already has an image, it is marked as outdated.',
      inputSchema: {
        chapterId: z.string(),
        panelId: z.string(),
        ...panelFields,
        description: panelFields.description.optional(),
        useContinuity: z.boolean().optional().describe('Send the previous panel as continuity reference'),
        removeSketch: z.boolean().optional().describe('Delete the layout sketch of this panel'),
        speakerPos: z
          .record(z.string(), z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }))
          .optional()
          .describe('Character ID → where that speaker is in the picture (0..1 of the panel, x from left, y from top); bubble tails point there. Replaces all markers of the panel.'),
      },
    },
    async ({ chapterId, panelId, description, shot, characterIds, worldIds, variantIds, dialogue, sfx, strip, fill, useContinuity, removeSketch, speakerPos }) => {
      const { project } = await mutateProject((d) => {
        const f = findPanel(d as Project, chapterId, panelId);
        if (!f) throw new ToolError(`Panel ${panelId} not found in chapter ${chapterId}.`);
        const pn = f.panel;
        if (description !== undefined) pn.description = description;
        if (shot !== undefined) pn.shot = cleanShot(shot);
        if (characterIds !== undefined) pn.characterIds = cleanIds(d as Project, characterIds, 'char').slice(0, 3);
        if (worldIds !== undefined) pn.worldIds = cleanIds(d as Project, worldIds, 'world');
        // Re-validate variant choices: owners may have left the panel.
        pn.variantIds = cleanVariantIds(d as Project, variantIds ?? pn.variantIds, pn.characterIds, pn.worldIds);
        if (dialogue !== undefined) {
          // Keep bubble positions the user dragged into place for lines that did not change.
          const old = pn.dialogue;
          pn.dialogue = cleanDialogue(d as Project, dialogue).map((nd) => {
            const same = old.find((o) => o.pos && o.kind === nd.kind && o.text === nd.text);
            return same ? { ...nd, pos: same.pos } : nd;
          });
        }
        if (sfx !== undefined) pn.sfx = sfx;
        if (useContinuity !== undefined) pn.useContinuity = useContinuity;
        if (fill !== undefined) {
          if (fill === 'none') delete pn.fill;
          else pn.fill = fill;
        }
        if (strip !== undefined) {
          const next = cleanStrip({ ...stripOf(pn), ...strip })!;
          if (next.aspect !== stripOf(pn).aspect) markVisualChange(pn);
          pn.strip = next;
        }
        const contentChanged = [description, shot, characterIds, worldIds, variantIds].some((v) => v !== undefined);
        if (contentChanged) markVisualChange(pn);
        if (speakerPos !== undefined) pn.speakerPos = speakerPos;
        if (removeSketch) {
          delete pn.sketch;
          delete pn.sketchStale;
        }
      }, SOURCE);
      return text(panelView(findPanel(project, chapterId, panelId)!.panel));
    },
  );

  server.registerTool(
    'add_panel',
    {
      description: 'Add a panel to a page (the layout is re-picked for the new panel count).',
      inputSchema: { chapterId: z.string(), pageId: z.string(), afterPanelId: z.string().optional().describe('Default: at the end'), ...panelFields },
    },
    async ({ chapterId, pageId, afterPanelId, ...raw }) => {
      const { result } = await mutateProject((d) => {
        const pg = chapterOf(d, chapterId).pages.find((x) => x.id === pageId);
        if (!pg) throw new ToolError(`Page ${pageId} not found.`);
        if (pg.panels.length >= 7) throw new ToolError('A page holds at most 7 panels.');
        const pn = panelFromRaw(d as Project, raw);
        const at = afterPanelId ? pg.panels.findIndex((x) => x.id === afterPanelId) + 1 : pg.panels.length;
        pg.panels.splice(at > 0 ? at : pg.panels.length, 0, pn);
        pg.layoutId = pickLayout(pg.layoutId, pg.panels.length);
        return pn.id;
      }, SOURCE);
      return text({ panelId: result });
    },
  );

  server.registerTool(
    'delete_panel',
    { description: 'Delete a panel (the page layout is re-picked).', inputSchema: { chapterId: z.string(), panelId: z.string() }, annotations: { destructiveHint: true } },
    async ({ chapterId, panelId }) => {
      await mutateProject((d) => {
        const f = findPanel(d as Project, chapterId, panelId);
        if (!f) throw new ToolError(`Panel ${panelId} not found.`);
        f.page.panels.splice(f.panelIndex, 1);
        if (f.page.panels.length) f.page.layoutId = pickLayout(f.page.layoutId, f.page.panels.length);
      }, SOURCE);
      return text('Deleted.');
    },
  );

  // ---- images
  server.registerTool(
    'generate_character_sheet',
    {
      description:
        'Generate a character sheet (turnaround + expressions, 16:9, in the project palette) from the character fields – or for one of its variants (variantId; the base sheet is used as reference) – or refine the main sheet with refineInstruction. New sheets become the main sheet only if none exists yet.',
      inputSchema: { characterId: z.string(), variantId: z.string().optional(), count, refineInstruction: z.string().optional(), preview, backend },
    },
    async ({ characterId, variantId, count: n, refineInstruction, preview: show, backend: b }) =>
      generate({ kind: 'character', characterId, variantId, numImages: n, refineInstruction, backend: b }, show),
  );

  server.registerTool(
    'generate_world_image',
    {
      description: 'Generate a reference image for a world entry (location, object, creature, …) or one of its variants (variantId; the base image is used as reference so the design stays the same).',
      inputSchema: { worldEntryId: z.string(), variantId: z.string().optional(), count, preview, backend },
    },
    async ({ worldEntryId, variantId, count: n, preview: show, backend: b }) =>
      generate({ kind: 'world', worldId: worldEntryId, variantId, numImages: n, backend: b }, show),
  );

  server.registerTool(
    'generate_panel_image',
    {
      description:
        "Generate the image for a panel using the characters' main sheets, the location image and (optionally) the previous panel as references; or refine the selected image with refineInstruction. The newest image becomes the selected one.",
      inputSchema: { chapterId: z.string(), panelId: z.string(), count, refineInstruction: z.string().optional(), preview, backend },
    },
    async ({ chapterId, panelId, count: n, refineInstruction, preview: show, backend: b }) =>
      generate({ kind: 'panel', chapterId, panelId, numImages: n, refineInstruction, backend: b }, show),
  );

  server.registerTool(
    'generate_panel_sketches',
    {
      description:
        'Cheap rough pencil layout sketches (≈ $0.006 each, no character consistency) for panels of a chapter, one page or the given panels – to check composition, camera and poses before generating real images. By default only panels that still need an image and have no up-to-date sketch. Sketches are for planning only and are never sent to the image model (they would pull the art towards their own style). Inspect sketches with view_image (sketchImageId).',
      inputSchema: {
        chapterId: z.string(),
        pageId: z.string().optional(),
        panelIds: z.array(z.string()).optional().describe('Sketch exactly these panels (overrides pageId and the default filter)'),
        redo: z.boolean().optional().describe('Also re-sketch panels that already have an up-to-date sketch or image'),
        backend,
      },
    },
    async ({ chapterId, pageId, panelIds, redo, backend: b }) => {
      const ch = chapterOf(await requireProject(), chapterId);
      const pages = pageId ? ch.pages.filter((pg) => pg.id === pageId) : ch.pages;
      const all = pages.flatMap((pg) => pg.panels).filter((pn) => needsImage(pn) && pn.description.trim());
      const targets = panelIds
        ? ch.pages.flatMap((pg) => pg.panels).filter((pn) => panelIds.includes(pn.id) && needsImage(pn))
        : all.filter((pn) => redo || ((!pn.sketch || pn.sketchStale) && (!pn.selectedImageId || pn.imageStale)));
      const done: { panelId: string; sketchImageId: string }[] = [];
      const failed: { panelId: string; error: string }[] = [];
      let cost = 0;
      // No continuity between sketches, so a few run side by side.
      for (let i = 0; i < targets.length; i += 4) {
        await Promise.all(
          targets.slice(i, i + 4).map(async (pn) => {
            try {
              const r = await generateImages({ kind: 'panel', chapterId, panelId: pn.id, sketch: true, rewrite: false, backend: b, locale: 'en' }, SOURCE);
              done.push({ panelId: pn.id, sketchImageId: r.images[0].id });
              cost += r.cost;
            } catch (e) {
              failed.push({ panelId: pn.id, error: e instanceof Error ? e.message : String(e) });
            }
          }),
        );
      }
      const order = new Map(targets.map((pn, k) => [pn.id, k]));
      done.sort((a, b) => order.get(a.panelId)! - order.get(b.panelId)!);
      return text({ sketched: done, ...(failed.length ? { failed } : {}), costUsd: Number(cost.toFixed(3)) });
    },
  );

  server.registerTool(
    'generate_missing_panel_images',
    {
      description:
        'Generate images for all panels of a chapter (or one page) that have no image yet or are outdated, one after another so continuity references work. Can take several minutes and costs money per panel.',
      inputSchema: { chapterId: z.string(), pageId: z.string().optional(), backend },
    },
    async ({ chapterId, pageId, backend: b }) => {
      const ch = chapterOf(await requireProject(), chapterId);
      const pages = pageId ? ch.pages.filter((pg) => pg.id === pageId) : ch.pages;
      const targets = pages.flatMap((pg) => pg.panels.filter((pn) => needsImage(pn) && (!pn.selectedImageId || pn.imageStale) && pn.description.trim()).map((pn) => pn.id));
      const done: string[] = [];
      let cost = 0;
      for (const panelId of targets) {
        try {
          const r = await generateImages({ kind: 'panel', chapterId, panelId, numImages: 1, backend: b, locale: 'en' }, SOURCE);
          done.push(panelId);
          cost += r.cost;
        } catch (e) {
          return text({ generated: done, failedPanelId: panelId, error: e instanceof Error ? e.message : String(e), costUsd: Number(cost.toFixed(3)) });
        }
      }
      return text({ generated: done, costUsd: Number(cost.toFixed(3)) });
    },
  );

  server.registerTool(
    'select_image',
    {
      description: 'Choose the main sheet of a character, the main image of a world entry, the main image of a variant (with variantId), or the selected image of a panel.',
      inputSchema: {
        imageId: z.string(),
        characterId: z.string().optional(),
        worldEntryId: z.string().optional(),
        variantId: z.string().optional().describe('With characterId or worldEntryId: select the main image of this variant'),
        chapterId: z.string().optional(),
        panelId: z.string().optional(),
      },
    },
    async ({ imageId, characterId, worldEntryId, variantId, chapterId, panelId }) => {
      await mutateProject((d) => {
        if (variantId && (characterId || worldEntryId)) {
          const v = variantOf(ownerOf(d as Project, (characterId ?? worldEntryId)!), variantId);
          if (!v.images.some((s) => s.id === imageId)) throw new ToolError('Image does not belong to this variant.');
          v.canonicalImageId = imageId;
        } else if (characterId) {
          const c = characterOf(d, characterId);
          if (!c.sheets.some((s) => s.id === imageId)) throw new ToolError('Image does not belong to this character.');
          c.canonicalSheetId = imageId;
        } else if (worldEntryId) {
          const w = worldOf(d, worldEntryId);
          if (!w.images.some((s) => s.id === imageId)) throw new ToolError('Image does not belong to this world entry.');
          w.canonicalImageId = imageId;
        } else if (chapterId && panelId) {
          const f = findPanel(d as Project, chapterId, panelId);
          if (!f || !f.panel.images.some((s) => s.id === imageId)) throw new ToolError('Image does not belong to this panel.');
          f.panel.selectedImageId = imageId;
        } else throw new ToolError('Pass characterId, worldEntryId, or chapterId + panelId.');
      }, SOURCE);
      return text('Selected.');
    },
  );

  // ---- variants
  server.registerTool(
    'create_variant',
    {
      description:
        'Add a variant (another look/version with its own reference image) to a character (age, outfit, form) or a visual world entry (e.g. potion grade). Returns its ID.',
      inputSchema: { ownerId: z.string().describe('Character or world entry ID'), ...variantFields, name: z.string() },
    },
    async ({ ownerId, ...fields }) => {
      const id = uid();
      await mutateProject((d) => void ownerOf(d as Project, ownerId).variants.push(newVariant({ ...defined(fields), id })), SOURCE);
      return text({ id });
    },
  );

  server.registerTool(
    'update_variant',
    { description: 'Update fields of a variant. Only passed fields change.', inputSchema: { ownerId: z.string(), variantId: z.string(), ...variantFields } },
    async ({ ownerId, variantId, ...fields }) => {
      const { project } = await mutateProject((d) => Object.assign(variantOf(ownerOf(d as Project, ownerId), variantId), defined(fields)), SOURCE);
      return text(variantView(variantOf(ownerOf(project, ownerId), variantId)));
    },
  );

  server.registerTool(
    'delete_variant',
    { description: 'Delete a variant; panels using it fall back to the base look.', inputSchema: { ownerId: z.string(), variantId: z.string() }, annotations: { destructiveHint: true } },
    async ({ ownerId, variantId }) => {
      await mutateProject((d) => {
        variantOf(ownerOf(d as Project, ownerId), variantId);
        removeVariant(d as Project, ownerId, variantId);
      }, SOURCE);
      return text('Deleted.');
    },
  );

  // ---- status snapshots
  server.registerTool(
    'set_status',
    {
      description:
        "Create or replace a character's status snapshot (the values of their status window at one point in the story). Pass snapshotId to replace an existing one; fields are given in display order and grouped by \"group\". Returns the snapshot ID.",
      inputSchema: {
        characterId: z.string(),
        snapshotId: z.string().optional(),
        label: z.string().describe('Point in time, e.g. "Age 10"'),
        fields: z.array(statusFieldInput),
      },
    },
    async ({ characterId, snapshotId, label, fields }) => {
      const { result } = await mutateProject((d) => {
        const c = characterOf(d, characterId);
        const snap = { id: snapshotId ?? uid(), label, fields: fields.map((f) => ({ id: uid(), group: f.group, label: f.label, value: f.value, hidden: f.hidden })) };
        const i = snapshotId ? c.statuses.findIndex((s) => s.id === snapshotId) : -1;
        if (snapshotId && i < 0) throw new ToolError(`Status snapshot ${snapshotId} not found.`);
        if (i >= 0) c.statuses[i] = snap;
        else c.statuses.push(snap);
        return snap.id;
      }, SOURCE);
      return text({ snapshotId: result });
    },
  );

  server.registerTool(
    'delete_status',
    { description: 'Delete a status snapshot of a character.', inputSchema: { characterId: z.string(), snapshotId: z.string() }, annotations: { destructiveHint: true } },
    async ({ characterId, snapshotId }) => {
      await mutateProject((d) => {
        if (!characterOf(d, characterId).statuses.some((s) => s.id === snapshotId)) throw new ToolError(`Status snapshot ${snapshotId} not found.`);
        removeStatusSnapshot(d as Project, characterId, snapshotId);
      }, SOURCE);
      return text('Deleted.');
    },
  );

  // ---- arcs
  const arcFields = {
    title: z.string().optional(),
    timeframe: z.string().optional().describe('In-story time span, e.g. "Age 0–15"'),
    summary: z.string().optional(),
  };
  server.registerTool(
    'create_arc',
    { description: 'Create a story arc (a larger section that chapters belong to). Returns its ID.', inputSchema: { ...arcFields, title: z.string() } },
    async (args) => {
      const id = uid();
      await mutateProject((d) => void d.arcs.push(newArc({ ...defined(args), id })), SOURCE);
      return text({ id });
    },
  );

  server.registerTool(
    'update_arc',
    { description: 'Update an arc. Only passed fields change.', inputSchema: { arcId: z.string(), ...arcFields } },
    async ({ arcId, ...fields }) => {
      await mutateProject((d) => {
        const a = d.arcs.find((x) => x.id === arcId);
        if (!a) throw new ToolError(`Arc ${arcId} not found.`);
        Object.assign(a, defined(fields));
      }, SOURCE);
      return text('Updated.');
    },
  );

  server.registerTool(
    'delete_arc',
    { description: 'Delete an arc (its chapters stay, without arc).', inputSchema: { arcId: z.string() }, annotations: { destructiveHint: true } },
    async ({ arcId }) => {
      await mutateProject((d) => {
        checkArc(d as Project, arcId);
        removeArc(d as Project, arcId);
      }, SOURCE);
      return text('Deleted.');
    },
  );

  // ---- style references
  server.registerTool(
    'set_style_references',
    {
      description:
        'Set up to 3 images (any image of the project, by ID) as style references: every generated image copies their drawing style, not their content. An empty list removes them.',
      inputSchema: { imageIds: z.array(z.string()).max(3) },
    },
    async ({ imageIds }) => {
      await mutateProject((d) => {
        const all = allImages(d as Project);
        const refs = imageIds.map((id) => {
          const img = all.get(id);
          if (!img) throw new ToolError(`Image ${id} not found in the project.`);
          return { ...img };
        });
        d.story.styleRefs = refs;
      }, SOURCE);
      return text('Updated.');
    },
  );

  server.registerTool(
    'view_image',
    { description: 'Show an image (character sheet, world image or panel) by its ID.', inputSchema: { imageId: z.string() }, annotations: { readOnlyHint: true } },
    async ({ imageId }) => {
      const c = await imageContent(imageId);
      if (!c) throw new ToolError(`Image ${imageId} not found.`);
      return { content: [c] };
    },
  );

  return server;
}

/** Handles `POST /mcp` (stateless: a fresh server + transport per request). */
export async function handleMcp(req: IncomingMessage, res: ServerResponse, body: unknown): Promise<void> {
  const server = createServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
