import type { GenerationSettings } from '../types';

const RES_MULT: Record<string, number> = { '0.5K': 0.75, '1K': 1, '2K': 1.5 };

/** Estimated USD for `n` images with the current image settings (local ComfyUI is free). */
export function estimateImageCost(settings: GenerationSettings, n: number): number {
  if (settings.imageBackend === 'comfyui') return 0;
  return settings.costPerImage * (RES_MULT[settings.resolution] ?? 1) * n;
}

/** Estimated USD for `n` layout sketches. */
export function estimateSketchCost(settings: GenerationSettings, n: number): number {
  if (settings.imageBackend === 'comfyui') return 0;
  return settings.costPerSketch * n;
}
