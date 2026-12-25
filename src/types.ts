import type { Effort, LlmBackend } from './lib/llmTypes';
import type { LocaleSetting } from './i18n';

export type ID = string;

/** A generated or uploaded image. The pixel data lives on the server (`data/images/<id>`). */
export interface ImageRef {
  id: ID;
  createdAt: number;
  prompt: string;
  note?: string;
  /** Only set when the blob could not be downloaded. */
  remoteUrl?: string;
}

/**
 * Another look of a character (age, outfit, transformation) or version of a world entry
 * (e.g. potion grades). Has its own reference images; panels pick it via `Panel.variantIds`.
 */
export interface Variant {
  id: ID;
  name: string;
  /** Full visual description of this variant. Empty = same as the base entry. */
  appearance: string;
  /** Characters only: outfit of this variant. Empty = base outfit. */
  outfit: string;
  notes: string;
  images: ImageRef[];
  canonicalImageId?: ID;
}

/** One line of a status window, e.g. group "Levels", label "Combat", value "Lv. 2". */
export interface StatusField {
  id: ID;
  /** Section in the window ("Levels", "Attributes", "Skills"…). Empty = no heading. */
  group: string;
  label: string;
  value: string;
  /** Not visible to normal appraisal – only in the "full" view of a system window. */
  hidden: boolean;
}

/** A character's status at one point of the story (e.g. "Age 10"). */
export interface StatusSnapshot {
  id: ID;
  label: string;
  fields: StatusField[];
}

export interface Character {
  id: ID;
  name: string;
  role: string;
  appearance: string;
  outfit: string;
  personality: string;
  backstory: string;
  notes: string;
  sheets: ImageRef[];
  canonicalSheetId?: ID;
  variants: Variant[];
  statuses: StatusSnapshot[];
}

export type WorldKind = 'location' | 'faction' | 'people' | 'object' | 'item' | 'creature' | 'lore' | 'rule' | 'other';

export interface WorldEntry {
  id: ID;
  kind: WorldKind;
  name: string;
  description: string;
  /** What it looks like – used for image prompts. */
  visual: string;
  images: ImageRef[];
  canonicalImageId?: ID;
  /** The entry this one belongs to or lies in (Ashbrook → Lumeria). */
  parentId: ID | null;
  variants: Variant[];
}

export type DialogueKind = 'speech' | 'thought' | 'narration' | 'shout' | 'broadcast' | 'system';

/** Content of a `system` dialogue (a game-UI window drawn by the app). */
export interface SystemWindow {
  /** Header, e.g. "STATUS", "NEW SKILL", "QUEST". */
  title: string;
  /** Light (default) or dark semi-transparent window. */
  style?: 'light' | 'dark';
  /** Render this status snapshot above the dialogue text. */
  status?: {
    characterId: ID;
    snapshotId: ID;
    /** Also show hidden fields (what only special sight reveals). */
    full: boolean;
  };
}

export interface Dialogue {
  id: ID;
  speakerId: ID | null;
  kind: DialogueKind;
  /** For `system`: body lines (newlines are kept). */
  text: string;
  /** Only for kind `system`. */
  system?: SystemWindow;
  /** Bubble center relative to the panel (0..1). Empty = automatic placement. */
  pos?: { x: number; y: number };
  /** Joined to the previous bubble (same speaker, same kind): one long thought or sentence split over two bubbles. */
  chain?: boolean;
}

export interface Panel {
  id: ID;
  description: string;
  shot: string;
  characterIds: ID[];
  worldIds: ID[];
  /** Character/world ID → variant ID shown in this panel (missing = base look). */
  variantIds: Record<ID, ID>;
  dialogue: Dialogue[];
  sfx: string;
  images: ImageRef[];
  selectedImageId?: ID;
  /** Content changed after the image was generated. */
  imageStale?: boolean;
  /** Send the previous panel along as a continuity reference. */
  useContinuity: boolean;
  /** Webtoon format only: size and spacing in the vertical strip (missing = defaults). */
  strip?: StripLook;
  /** Solid panel drawn by the app instead of a generated image (black/white transitions, impacts). */
  fill?: PanelFill;
  /**
   * Cheap rough pencil sketch of the composition, for planning only. It is never sent to the image
   * model: as a reference it pulled the art towards its own detailed storybook look.
   */
  sketch?: ImageRef;
  /** Content changed after the sketch was made. */
  sketchStale?: boolean;
  /** Where each speaking character is in the picture (0..1 of the panel); bubble tails point there. */
  speakerPos?: Record<ID, { x: number; y: number }>;
}

/** black / white = plain colour, impact = black with a jagged white flash, structure = black with faint geometric lines (the Worldsight motif). */
export type PanelFill = 'black' | 'white' | 'impact' | 'structure';
export const PANEL_FILLS: PanelFill[] = ['black', 'white', 'impact', 'structure'];

/** How a chapter is laid out: printed-style pages or one vertical scroll strip (webtoon). */
export type ComicFormat = 'pages' | 'webtoon';

/** Whether images are drawn in black and white (ink + grayscale) or in full colour. */
export type ComicPalette = 'bw' | 'color';

/** White space above a panel in the strip: tight, normal, wide (beat), scene change. */
export type StripGap = 0 | 1 | 2 | 3;

export interface StripLook {
  /** Width:height, e.g. "4:3" – also the aspect ratio of the generated image. */
  aspect: string;
  gap: StripGap;
  /** -1…1: slant of the top/bottom edge (positive = rises to the right, so equal values give parallel edges). */
  slantTop: number;
  slantBottom: number;
  /** Edge to edge instead of with side margins. */
  fullWidth: boolean;
  /** Small panel laid over the lower left/right corner of the previous panel instead of below it. */
  overlay?: 'left' | 'right';
}

export const STRIP_ASPECTS = ['21:9', '16:9', '4:3', '1:1', '4:5', '3:4', '2:3', '9:16'] as const;

export const DEFAULT_STRIP: StripLook = { aspect: '4:3', gap: 1, slantTop: 0, slantBottom: 0, fullWidth: false };

export interface Page {
  id: ID;
  layoutId: string;
  notes: string;
  panels: Panel[];
}

export interface Arc {
  id: ID;
  title: string;
  /** In-story time span, e.g. "Age 0–15". */
  timeframe: string;
  summary: string;
}

export interface Chapter {
  id: ID;
  title: string;
  goal: string;
  summary: string;
  arcId: ID | null;
  /** In-story time of the chapter, e.g. "Age 8". */
  timeframe: string;
  pages: Page[];
  /** Snapshot at the last sync – baseline for the impact check. */
  baseline?: string;
}

export interface StoryBible {
  title: string;
  /** Language the story itself is written in (dialogue, descriptions, summaries), e.g. "English" or "German". */
  language: string;
  premise: string;
  genre: string;
  tone: string;
  artStyle: string;
  /**
   * Short, literal art style for local models (FLUX 3 Klein via ComfyUI): they draw every sentence they get,
   * so general mood words (e.g. "speed lines in action moments") end up in every image. Empty = artStyle.
   */
  localArtStyle: string;
  /** Images whose drawing style (not content) every generated image should follow. */
  styleRefs: ImageRef[];
  arcNotes: string;
  format: ComicFormat;
  palette: ComicPalette;
}

export interface CostEntry {
  at: number;
  kind: 'image' | 'text';
  usd: number;
  label: string;
}

export interface Project {
  version: 9;
  story: StoryBible;
  characters: Character[];
  world: WorldEntry[];
  arcs: Arc[];
  chapters: Chapter[];
  costs: CostEntry[];
}

/** Per-browser preferences (localStorage). */
export interface UiSettings {
  /** UI language; `auto` follows the browser. */
  uiLanguage: LocaleSetting;
  readingDirection: 'rtl' | 'ltr';
}

/** Generation settings, stored on the server so the app and MCP clients use the same models. */
export interface GenerationSettings {
  /** Where the story AI runs – see LlmBackend. */
  llmBackend: LlmBackend;
  /** OpenRouter model ID for the `fal` backend. */
  llmModel: string;
  anthropicModel: string;
  /** Model alias or ID for `claude --model`. */
  claudeCliModel: string;
  llmEffort: Effort;
  llmTimeoutSec: number;
  textToImageModel: string;
  editModel: string;
  resolution: '0.5K' | '1K' | '2K';
  costPerImage: number;
  /** Cheap text-to-image endpoint for layout sketches (FLUX-style `image_size` parameters). */
  sketchModel: string;
  costPerSketch: number;
  safetyTolerance: '1' | '2' | '3' | '4' | '5' | '6';
  /** Where images and sketches run: fal (paid, Nano Banana) or a local ComfyUI with FLUX 3 Klein (free). */
  imageBackend: ImageBackend;
  /** ComfyUI base URL; empty = $COMFY_URL or http://127.0.0.1:8188. */
  comfyUrl: string;
  /** Model files in ComfyUI's models/ folders (diffusion_models, text_encoders, vae). */
  comfyUnet: string;
  comfyClip: string;
  comfyVae: string;
  comfySteps: number;
  /** Story AI turns the user's texts into concrete English picture descriptions before every image. */
  promptRewrite: boolean;
}

export type ImageBackend = 'fal' | 'comfyui';

export type Settings = UiSettings & GenerationSettings;

export const DEFAULT_UI_SETTINGS: UiSettings = {
  uiLanguage: 'auto',
  readingDirection: 'rtl',
};

export const DEFAULT_GENERATION_SETTINGS: GenerationSettings = {
  llmBackend: 'fal',
  llmModel: 'anthropic/claude-sonnet-5.5',
  anthropicModel: 'claude-opus-5-5',
  claudeCliModel: 'opus',
  llmEffort: 'medium',
  llmTimeoutSec: 600,
  textToImageModel: 'fal-ai/nano-banana-2',
  editModel: 'fal-ai/nano-banana-2/edit',
  resolution: '1K',
  costPerImage: 0.08,
  sketchModel: 'fal-ai/flux-2/klein/9b',
  costPerSketch: 0.006,
  safetyTolerance: '4',
  imageBackend: 'fal',
  comfyUrl: '',
  comfyUnet: 'flux3-image-klein-int8-convrot.safetensors',
  comfyClip: 'qwen3vl_4b_int8_convrot.safetensors',
  comfyVae: 'flux2-vae.safetensors',
  comfySteps: 16,
  promptRewrite: true,
};

export const DEFAULT_SETTINGS: Settings = { ...DEFAULT_UI_SETTINGS, ...DEFAULT_GENERATION_SETTINGS };

/** API keys live only on the server (secrets file or environment); the app only sees this status. */
export type SecretName = 'falKey' | 'anthropicApiKey';
export interface SecretStatus {
  set: boolean;
  source: 'env' | 'file' | null;
  /** Last characters of the key, for recognition. */
  hint?: string;
}

/** `en` goes into image prompts; UI labels live in i18n (`enums.shots.<id>`). */
export const SHOTS: { id: string; en: string }[] = [
  { id: 'establishing', en: 'wide establishing shot showing the whole environment' },
  { id: 'full', en: 'full body shot' },
  { id: 'medium', en: 'medium shot from the waist up' },
  { id: 'closeup', en: 'close-up on the face' },
  { id: 'extreme', en: 'extreme close-up on eyes or a detail' },
  { id: 'over-shoulder', en: 'over-the-shoulder shot' },
  { id: 'low-angle', en: 'dramatic low-angle shot looking up' },
  { id: 'high-angle', en: 'high-angle shot looking down' },
  { id: 'action', en: 'dynamic action shot with speed lines and motion' },
  { id: 'detail', en: 'detail insert shot of an object' },
];

/** UI labels live in i18n (`enums.worldKinds.<id>`). */
export const WORLD_KINDS: { id: WorldKind }[] = [
  { id: 'location' },
  { id: 'faction' },
  { id: 'people' },
  { id: 'object' },
  { id: 'item' },
  { id: 'creature' },
  { id: 'lore' },
  { id: 'rule' },
  { id: 'other' },
];

/** UI labels live in i18n (`enums.dialogueKinds.<id>`). */
export const DIALOGUE_KINDS: { id: DialogueKind }[] = [
  { id: 'speech' },
  { id: 'thought' },
  { id: 'shout' },
  { id: 'narration' },
  { id: 'broadcast' },
  { id: 'system' },
];

/** World kinds that have a look (reference images, variants, image prompts). */
export const VISUAL_WORLD_KINDS: WorldKind[] = ['location', 'faction', 'people', 'object', 'item', 'creature'];

export function uid(): ID {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 10);
}

export function emptyProject(): Project {
  return {
    version: 9,
    story: {
      title: 'My Manga',
      language: 'English',
      premise: '',
      genre: '',
      tone: '',
      artStyle: 'Classic shōnen manga style, clean ink lines, screentone shading, dynamic compositions',
      localArtStyle: '',
      styleRefs: [],
      arcNotes: '',
      format: 'pages',
      palette: 'bw',
    },
    characters: [],
    world: [],
    arcs: [],
    chapters: [],
    costs: [],
  };
}

export function newPanel(partial: Partial<Panel> = {}): Panel {
  return {
    id: uid(),
    description: '',
    shot: 'medium',
    characterIds: [],
    worldIds: [],
    variantIds: {},
    dialogue: [],
    sfx: '',
    images: [],
    useContinuity: true,
    ...partial,
  };
}

export function newCharacter(partial: Partial<Character> = {}): Character {
  return {
    id: uid(),
    name: '',
    role: '',
    appearance: '',
    outfit: '',
    personality: '',
    backstory: '',
    notes: '',
    sheets: [],
    variants: [],
    statuses: [],
    ...partial,
  };
}

export function newWorldEntry(partial: Partial<WorldEntry> = {}): WorldEntry {
  return { id: uid(), kind: 'location', name: '', description: '', visual: '', images: [], parentId: null, variants: [], ...partial };
}

export function newVariant(partial: Partial<Variant> = {}): Variant {
  return { id: uid(), name: '', appearance: '', outfit: '', notes: '', images: [], ...partial };
}

export function newChapter(partial: Partial<Chapter> = {}): Chapter {
  return { id: uid(), title: '', goal: '', summary: '', arcId: null, timeframe: '', pages: [], ...partial };
}

export function newArc(partial: Partial<Arc> = {}): Arc {
  return { id: uid(), title: '', timeframe: '', summary: '', ...partial };
}
