/**
 * Shared types for the backend API. Imported by the app (src/) and the Node server (server/).
 */
import type { GenerationSettings, ImageBackend, ImageRef, Project, SecretName, SecretStatus } from '../types';

/** Where the story AI runs. All backends are called through the server (`POST /api/llm`). */
export type LlmBackend = 'fal' | 'anthropic' | 'claude-cli';

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Backend, model, effort and keys come from the server's generation settings. */
export interface LlmRequest {
  system: string;
  prompt: string;
  maxTokens?: number;
  /** Only used by the `fal` backend (Claude models no longer accept sampling parameters). */
  temperature?: number;
  /** Picture for the model to look at (server-side only; ignored by the `fal` backend). */
  image?: LlmImage;
}

export interface LlmImage {
  mediaType: string;
  /** Base64. */
  data: string;
}

export interface LlmResponse {
  text: string;
  /** Cost in USD where known (API: computed from usage, CLI: as reported by the CLI). */
  cost: number;
  model?: string;
  /** Display name of the backend, for the cost counter. */
  via: string;
}

export interface BackendStatus {
  claudeCli: { available: boolean; version?: string; /** Unknown if the CLI does not say. */ loggedIn?: boolean; error?: string };
}

// ---------------------------------------------------------------- project sync

export interface ProjectEnvelope {
  /** Increases with every change. 0 = no project stored yet. */
  revision: number;
  project: Project | null;
}

export interface SaveProjectRequest {
  /** Revision the client's change is based on; a mismatch is rejected with 409. */
  baseRevision: number;
  project: Project;
  clientId: string;
}

export interface SaveProjectResponse {
  revision: number;
}

/** Sent over `GET /api/events` whenever the stored project changes. */
export interface ProjectEvent {
  revision: number;
  /** Client ID of the browser tab that caused it, or `mcp` / `server`. */
  source: string;
}

// ---------------------------------------------------------------- settings

export interface SettingsResponse {
  settings: GenerationSettings;
  secrets: Record<SecretName, SecretStatus>;
}

export interface SettingsUpdate {
  settings?: Partial<GenerationSettings>;
  /** New key values; an empty string removes the stored key. */
  secrets?: Partial<Record<SecretName, string>>;
}

// ---------------------------------------------------------------- image generation

export type GenerateTarget =
  | { kind: 'character'; characterId: string; variantId?: string }
  | { kind: 'world'; worldId: string; variantId?: string }
  | { kind: 'panel'; chapterId: string; panelId: string };

export type GenerateRequest = GenerateTarget & {
  numImages?: number;
  /** Edit the current main/selected image instead of generating from scratch. */
  refineInstruction?: string;
  /** Panels only: make a cheap rough layout sketch instead of the real image. */
  sketch?: boolean;
  /** Overrides `settings.promptRewrite`: let the story AI turn the texts into picture descriptions first. */
  rewrite?: boolean;
  /** Overrides `settings.imageBackend` for this request. */
  backend?: ImageBackend;
  /** UI locale for image notes and cost labels. */
  locale?: string;
  clientId?: string;
};

/** `GET /api/comfy/status`: connection and model check of the local ComfyUI. */
export interface ComfyStatus {
  url: string;
  reachable: boolean;
  error?: string;
  /** Model files from the settings that ComfyUI does not have. */
  missing: string[];
  gpu?: string;
}

export interface GenerateResponse {
  images: ImageRef[];
  cost: number;
  revision: number;
  /** The images were made, but something needs attention (e.g. texts could not be rewritten). */
  warning?: string;
}
