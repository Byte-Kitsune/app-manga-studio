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
}

export type WorldKind = 'location' | 'faction' | 'object' | 'creature' | 'lore' | 'rule' | 'other';

export interface WorldEntry {
  id: ID;
  kind: WorldKind;
  name: string;
  description: string;
  /** What it looks like – used for image prompts. */
  visual: string;
  images: ImageRef[];
  canonicalImageId?: ID;
}

export type DialogueKind = 'speech' | 'thought' | 'narration' | 'shout';

export interface Dialogue {
  id: ID;
  speakerId: ID | null;
  kind: DialogueKind;
  text: string;
  /** Bubble center relative to the panel (0..1). Empty = automatic placement. */
  pos?: { x: number; y: number };
}

export interface Panel {
  id: ID;
  description: string;
  shot: string;
  characterIds: ID[];
  worldIds: ID[];
  dialogue: Dialogue[];
  sfx: string;
  images: ImageRef[];
  selectedImageId?: ID;
  /** Content changed after the image was generated. */
  imageStale?: boolean;
  /** Send the previous panel along as a continuity reference. */
  useContinuity: boolean;
}

export interface Page {
  id: ID;
  layoutId: string;
  notes: string;
  panels: Panel[];
}

export interface Chapter {
  id: ID;
  title: string;
  goal: string;
  summary: string;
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
  arcNotes: string;
}

export interface CostEntry {
  at: number;
  kind: 'image' | 'text';
  usd: number;
  label: string;
}

export interface Project {
  version: 2;
  story: StoryBible;
  characters: Character[];
  world: WorldEntry[];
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
  safetyTolerance: '1' | '2' | '3' | '4' | '5' | '6';
}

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
  safetyTolerance: '4',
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
  { id: 'object' },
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
];

export function uid(): ID {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 10);
}

export function emptyProject(): Project {
  return {
    version: 2,
    story: {
      title: 'My Manga',
      language: 'English',
      premise: '',
      genre: '',
      tone: '',
      artStyle: 'Classic shōnen manga style, clean ink lines, screentone shading, dynamic compositions',
      arcNotes: '',
    },
    characters: [],
    world: [],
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
    dialogue: [],
    sfx: '',
    images: [],
    useContinuity: true,
    ...partial,
  };
}
