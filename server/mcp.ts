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
import type { Chapter, Character, ImageRef, Page, Panel, Project, WorldEntry } from '../src/types.ts';
import { DIALOGUE_KINDS, SHOTS, uid } from '../src/types.ts';
import { cleanDialogue, cleanIds, cleanShot, panelFromRaw, type RawPanel } from '../src/lib/sanitize.ts';
import { LAYOUTS, layoutsFor } from '../src/lib/layouts.ts';
import { findPanel } from '../src/lib/imageJobs.ts';
import type { GenerateRequest } from '../src/lib/llmTypes.ts';
import { generateImages } from './generate.ts';
import { getProject, mutateProject, readImageFile, requireProject, sniffImageType } from './storage.ts';

const SOURCE = 'mcp';

const INSTRUCTIONS = `Manga Studio holds ONE black-and-white manga project: a story bible, characters, world entries
(locations, factions, objects, creatures, lore, rules) and chapters made of pages → panels → dialogue.

How to work with it:
- Start with get_overview to see IDs and the current state. Use get_chapter / get_character / get_world_entry for details.
- Write all story content (descriptions, dialogue, summaries, character fields) in the project's story language
  (story.language). Enum values and IDs stay as given.
- Character appearance must be concrete and visual (hair, face, build, distinctive marks) – it drives the character sheet,
  which is the consistency reference for every panel. Generate a sheet with generate_character_sheet, inspect it with
  view_image and pick the best one with select_image before generating panels.
- Panels: 1–3 characters each, describe only what is visible. Never put text into image descriptions – dialogue and SFX
  are rendered by the app. Shots: ${SHOTS.map((s) => s.id).join(', ')}.
- Image generation costs real money (≈ $0.08 per image at 1K) – generate one variant unless asked otherwise.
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

const imageSummary = (imgs: ImageRef[]) => imgs.map((i) => ({ id: i.id, note: i.note, createdAt: new Date(i.createdAt).toISOString() }));

function panelView(pn: Panel) {
  return {
    id: pn.id,
    description: pn.description,
    shot: pn.shot,
    characterIds: pn.characterIds,
    worldIds: pn.worldIds,
    dialogue: pn.dialogue.map((d) => ({ id: d.id, speakerId: d.speakerId, kind: d.kind, text: d.text })),
    sfx: pn.sfx,
    useContinuity: pn.useContinuity,
    selectedImageId: pn.selectedImageId ?? null,
    imageIds: pn.images.map((i) => i.id),
    imageStale: Boolean(pn.imageStale),
  };
}

function pageView(pg: Page, index: number) {
  return { id: pg.id, number: index + 1, layoutId: pg.layoutId, notes: pg.notes, panels: pg.panels.map(panelView) };
}

function pickLayout(layoutId: string | undefined, count: number): string {
  const l = layoutId && LAYOUTS.find((x) => x.id === layoutId);
  if (l && l.rects.length === count) return l.id;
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
  const r = await generateImages({ ...req, locale: 'en' }, SOURCE);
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
const worldKinds = ['location', 'faction', 'object', 'creature', 'lore', 'rule', 'other'] as const;

const dialogueInput = z.object({
  speakerId: z.string().nullable().optional().describe('Character ID; null/omitted for narration'),
  kind: z.enum(dialogueKinds).optional().describe('speech | thought | narration | shout'),
  text: z.string().describe('Short line, max. ~20 words'),
});

const panelFields = {
  description: z.string().describe('What is visible in the panel (no text/lettering)'),
  shot: z.enum(shotIds).optional(),
  characterIds: z.array(z.string()).optional().describe('1–3 character IDs in frame'),
  worldIds: z.array(z.string()).optional().describe('Location/world entry IDs'),
  dialogue: z.array(dialogueInput).optional(),
  sfx: z.string().optional().describe('Sound effect, rendered by the app'),
};
const panelInput = z.object(panelFields);

const pageInput = z.object({
  notes: z.string().optional().describe('Purpose of the page'),
  layoutId: z.string().optional().describe('Layout ID matching the panel count (see get_overview.layouts); auto-picked if omitted'),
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
};

const variants = z.number().int().min(1).max(4).default(1).describe('Number of image variants (each costs money)');
const preview = z.boolean().default(true).describe('Return the generated images so you can look at them');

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
        story: p.story,
        characters: p.characters.map((c) => ({ id: c.id, name: c.name, role: c.role, sheets: c.sheets.length, mainSheetId: c.canonicalSheetId ?? null })),
        world: p.world.map((w) => ({ id: w.id, kind: w.kind, name: w.name, images: w.images.length, mainImageId: w.canonicalImageId ?? null })),
        chapters: p.chapters.map((ch, i) => {
          const panels = ch.pages.flatMap((pg) => pg.panels);
          return {
            id: ch.id,
            number: i + 1,
            title: ch.title,
            goal: ch.goal,
            hasSummary: Boolean(ch.summary.trim()),
            pages: ch.pages.length,
            panels: panels.length,
            panelsWithoutImage: panels.filter((pn) => !pn.selectedImageId).length,
          };
        }),
        layouts: LAYOUTS.map((l) => ({ id: l.id, panels: l.rects.length })),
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
        artStyle: z.string().optional().describe('Goes into every image prompt (black and white only)'),
        arcNotes: z.string().optional().describe('Rough story arc, turning points, ending'),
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
      return text({ ...c, sheets: imageSummary(c.sheets), mainSheetId: c.canonicalSheetId ?? null, canonicalSheetId: undefined });
    },
  );

  server.registerTool(
    'create_character',
    { description: 'Create a character. Returns its ID.', inputSchema: { ...characterFields, name: z.string() } },
    async (args) => {
      const id = uid();
      await mutateProject((d) => {
        d.characters.push({ id, name: args.name, role: '', appearance: '', outfit: '', personality: '', backstory: '', notes: '', sheets: [], ...defined(args) });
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
      return text({ ...c, sheets: c.sheets.length });
    },
  );

  server.registerTool(
    'delete_character',
    { description: 'Delete a character and remove it from all panels (its dialogue becomes narration).', inputSchema: { characterId: z.string() }, annotations: { destructiveHint: true } },
    async ({ characterId }) => {
      await mutateProject((d) => {
        characterOf(d, characterId);
        d.characters = d.characters.filter((x) => x.id !== characterId);
        d.chapters.forEach((ch) =>
          ch.pages.forEach((pg) =>
            pg.panels.forEach((pn) => {
              pn.characterIds = pn.characterIds.filter((id) => id !== characterId);
              pn.dialogue.forEach((dl) => {
                if (dl.speakerId === characterId) dl.speakerId = null;
              });
            }),
          ),
        );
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
      return text({ ...w, images: imageSummary(w.images), mainImageId: w.canonicalImageId ?? null, canonicalImageId: undefined });
    },
  );

  server.registerTool(
    'create_world_entry',
    { description: 'Create a world entry (location, faction, object, creature, lore, rule, other). Returns its ID.', inputSchema: { ...worldFields, kind: z.enum(worldKinds), name: z.string() } },
    async (args) => {
      const id = uid();
      await mutateProject((d) => {
        d.world.push({ id, kind: args.kind, name: args.name, description: '', visual: '', images: [], ...defined(args) });
      }, SOURCE);
      return text({ id });
    },
  );

  server.registerTool(
    'update_world_entry',
    { description: 'Update fields of a world entry. Only passed fields change.', inputSchema: { worldEntryId: z.string(), ...worldFields } },
    async ({ worldEntryId, ...fields }) => {
      const { project } = await mutateProject((d) => Object.assign(worldOf(d, worldEntryId), defined(fields)), SOURCE);
      const w = worldOf(project, worldEntryId);
      return text({ ...w, images: w.images.length });
    },
  );

  server.registerTool(
    'delete_world_entry',
    { description: 'Delete a world entry and remove it from all panels.', inputSchema: { worldEntryId: z.string() }, annotations: { destructiveHint: true } },
    async ({ worldEntryId }) => {
      await mutateProject((d) => {
        worldOf(d, worldEntryId);
        d.world = d.world.filter((x) => x.id !== worldEntryId);
        d.chapters.forEach((ch) => ch.pages.forEach((pg) => pg.panels.forEach((pn) => (pn.worldIds = pn.worldIds.filter((id) => id !== worldEntryId)))));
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
      return text({ id: ch.id, number: p.chapters.indexOf(ch) + 1, title: ch.title, goal: ch.goal, summary: ch.summary, pages: ch.pages.map(pageView) });
    },
  );

  server.registerTool(
    'create_chapter',
    {
      description: 'Create a chapter (empty storyboard). Returns its ID.',
      inputSchema: {
        title: z.string(),
        goal: z.string().optional().describe('What should happen in this chapter (bullet points are fine)'),
        afterChapterId: z.string().optional().describe('Insert after this chapter; default: at the end'),
      },
    },
    async ({ title, goal, afterChapterId }) => {
      const id = uid();
      await mutateProject((d) => {
        const ch: Chapter = { id, title, goal: goal ?? '', summary: '', pages: [] };
        const at = afterChapterId ? d.chapters.findIndex((c) => c.id === afterChapterId) + 1 : d.chapters.length;
        d.chapters.splice(at > 0 ? at : d.chapters.length, 0, ch);
      }, SOURCE);
      return text({ id });
    },
  );

  server.registerTool(
    'update_chapter',
    {
      description: 'Update title, goal or summary of a chapter. The summary is continuity context for later chapters.',
      inputSchema: { chapterId: z.string(), title: z.string().optional(), goal: z.string().optional(), summary: z.string().optional() },
    },
    async ({ chapterId, ...fields }) => {
      await mutateProject((d) => Object.assign(chapterOf(d, chapterId), defined(fields)), SOURCE);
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
          if (!l || l.rects.length !== pg.panels.length) throw new ToolError(`Layout ${layoutId} does not fit ${pg.panels.length} panels.`);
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
      },
    },
    async ({ chapterId, panelId, description, shot, characterIds, worldIds, dialogue, sfx, useContinuity }) => {
      const { project } = await mutateProject((d) => {
        const f = findPanel(d as Project, chapterId, panelId);
        if (!f) throw new ToolError(`Panel ${panelId} not found in chapter ${chapterId}.`);
        const pn = f.panel;
        if (description !== undefined) pn.description = description;
        if (shot !== undefined) pn.shot = cleanShot(shot);
        if (characterIds !== undefined) pn.characterIds = cleanIds(d as Project, characterIds, 'char').slice(0, 3);
        if (worldIds !== undefined) pn.worldIds = cleanIds(d as Project, worldIds, 'world');
        if (dialogue !== undefined) pn.dialogue = cleanDialogue(d as Project, dialogue);
        if (sfx !== undefined) pn.sfx = sfx;
        if (useContinuity !== undefined) pn.useContinuity = useContinuity;
        const contentChanged = [description, shot, characterIds, worldIds].some((v) => v !== undefined);
        if (contentChanged && pn.images.length) pn.imageStale = true;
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
        'Generate a character sheet (turnaround + expressions, 16:9, black and white) from the character fields, or refine the main sheet with refineInstruction. New sheets become the main sheet only if none exists yet.',
      inputSchema: { characterId: z.string(), variants, refineInstruction: z.string().optional(), preview },
    },
    async ({ characterId, variants: n, refineInstruction, preview: show }) =>
      generate({ kind: 'character', characterId, numImages: n, refineInstruction }, show),
  );

  server.registerTool(
    'generate_world_image',
    { description: 'Generate a reference image for a world entry (location, object, creature, …).', inputSchema: { worldEntryId: z.string(), variants, preview } },
    async ({ worldEntryId, variants: n, preview: show }) => generate({ kind: 'world', worldId: worldEntryId, numImages: n }, show),
  );

  server.registerTool(
    'generate_panel_image',
    {
      description:
        "Generate the image for a panel using the characters' main sheets, the location image and (optionally) the previous panel as references; or refine the selected image with refineInstruction. The newest image becomes the selected one.",
      inputSchema: { chapterId: z.string(), panelId: z.string(), variants, refineInstruction: z.string().optional(), preview },
    },
    async ({ chapterId, panelId, variants: n, refineInstruction, preview: show }) =>
      generate({ kind: 'panel', chapterId, panelId, numImages: n, refineInstruction }, show),
  );

  server.registerTool(
    'generate_missing_panel_images',
    {
      description:
        'Generate images for all panels of a chapter (or one page) that have no image yet or are outdated, one after another so continuity references work. Can take several minutes and costs money per panel.',
      inputSchema: { chapterId: z.string(), pageId: z.string().optional() },
    },
    async ({ chapterId, pageId }) => {
      const ch = chapterOf(await requireProject(), chapterId);
      const pages = pageId ? ch.pages.filter((pg) => pg.id === pageId) : ch.pages;
      const targets = pages.flatMap((pg) => pg.panels.filter((pn) => (!pn.selectedImageId || pn.imageStale) && pn.description.trim()).map((pn) => pn.id));
      const done: string[] = [];
      let cost = 0;
      for (const panelId of targets) {
        try {
          const r = await generateImages({ kind: 'panel', chapterId, panelId, numImages: 1, locale: 'en' }, SOURCE);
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
      description: 'Choose the main sheet of a character, the main image of a world entry, or the selected image of a panel.',
      inputSchema: {
        imageId: z.string(),
        characterId: z.string().optional(),
        worldEntryId: z.string().optional(),
        chapterId: z.string().optional(),
        panelId: z.string().optional(),
      },
    },
    async ({ imageId, characterId, worldEntryId, chapterId, panelId }) => {
      await mutateProject((d) => {
        if (characterId) {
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
