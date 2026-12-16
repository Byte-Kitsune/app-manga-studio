/**
 * Webtoon format: a chapter is one vertical scroll strip. Every page of the chapter is a section
 * of that strip; its panels are stacked top to bottom with white space between them, so speech
 * bubbles and captions can sit in the gaps.
 */
import type { Panel, StripGap, StripLook } from '../types';
import { DEFAULT_STRIP, STRIP_ASPECTS } from '../types';
import type { PxPanel, PxRect } from './layouts';

export const STRIP_W = 800;
/** Side margin of panels that are not full width. */
export const STRIP_MARGIN = 28;
/** White space above a panel per gap level. */
export const GAP_PX: Record<StripGap, number> = { 0: 18, 1: 70, 2: 180, 3: 380 };
/** Vertical offset of a fully slanted edge, as a share of the strip width. */
const SLANT = 0.09;
const BOTTOM_PAD = 40;
/** A gap at least this high above a panel takes the panel's first bubble (webtoon style). */
export const GAP_FOR_BUBBLES = 150;
/** Overlay panels: width as a share of the strip, distance from the side, share of the height below the base panel. */
const OVERLAY_W = 0.46;
const OVERLAY_INSET = 18;
const OVERLAY_HANG = 0.3;
/** Webtoon platforms recommend images of at most ~1280 px height at 800 px width. */
export const SLICE_H = 1280;

export function stripOf(pn: Panel): StripLook {
  return { ...DEFAULT_STRIP, ...pn.strip };
}

export function aspectValue(aspect: string): number {
  const [w, h] = aspect.split(':').map(Number);
  return w > 0 && h > 0 ? w / h : 4 / 3;
}

/** Valid strip settings from untrusted input (LLM, MCP). */
export function cleanStrip(raw: unknown): StripLook | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Partial<Record<keyof StripLook, unknown>>;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : d);
  const gap = Number(r.gap);
  return {
    aspect: STRIP_ASPECTS.includes(r.aspect as (typeof STRIP_ASPECTS)[number]) ? String(r.aspect) : DEFAULT_STRIP.aspect,
    gap: ([0, 1, 2, 3].includes(gap) ? gap : DEFAULT_STRIP.gap) as StripGap,
    slantTop: num(r.slantTop, 0),
    slantBottom: num(r.slantBottom, 0),
    fullWidth: r.fullWidth === true,
    ...(r.overlay === 'left' || r.overlay === 'right' ? { overlay: r.overlay } : {}),
  };
}

export interface StripGeometry {
  width: number;
  height: number;
  panels: PxPanel[];
  /** Area where a panel's bubbles may sit by default: the panel plus the white space above it. */
  bubbleAreas: PxRect[];
  /** White space above each panel in px. */
  gaps: number[];
}

export function stripGeometry(panels: Panel[]): StripGeometry {
  let y = 0;
  /** Lowest point reached so far (an overlay may hang below its base panel). */
  let bottom = 0;
  const out: PxPanel[] = [];
  const areas: PxRect[] = [];
  const gaps: number[] = [];
  for (const pn of panels) {
    const s = stripOf(pn);
    const base = out[out.length - 1];
    if (s.overlay && base) {
      // Laid over the lower corner of the previous panel, hanging a bit below it.
      const w = Math.round(STRIP_W * OVERLAY_W);
      const h = Math.round(w / aspectValue(s.aspect));
      const x0 = s.overlay === 'right' ? base.x + base.w - w - OVERLAY_INSET : base.x + OVERLAY_INSET;
      const y0 = base.y + base.h - Math.round(h * (1 - OVERLAY_HANG));
      const poly = [
        { x: x0, y: y0 },
        { x: x0 + w, y: y0 },
        { x: x0 + w, y: y0 + h },
        { x: x0, y: y0 + h },
      ];
      out.push({ x: x0, y: y0, w, h, poly, inset: true });
      areas.push({ x: x0, y: y0, w, h });
      gaps.push(0);
      bottom = Math.max(bottom, y0 + h);
      continue;
    }
    y = Math.max(y, bottom);
    const gap = GAP_PX[s.gap];
    y += gap;
    const x0 = s.fullWidth ? 0 : STRIP_MARGIN;
    const x1 = STRIP_W - x0;
    const w = x1 - x0;
    const h = Math.round(w / aspectValue(s.aspect));
    // Slants cut into the panel, so its bounding box stays y … y+h. Positive = the edge rises to the right.
    const t = s.slantTop * SLANT * STRIP_W;
    const b = s.slantBottom * SLANT * STRIP_W;
    const poly = [
      { x: x0, y: y + Math.max(0, t) },
      { x: x1, y: y + Math.max(0, -t) },
      { x: x1, y: y + h - Math.max(0, b) },
      { x: x0, y: y + h - Math.max(0, -b) },
    ];
    out.push({ x: x0, y, w, h, poly, inset: false });
    areas.push({ x: x0, y: y - gap, w, h: h + gap });
    gaps.push(gap);
    y += h;
    bottom = y;
  }
  return { width: STRIP_W, height: Math.max(200, Math.max(y, bottom) + BOTTOM_PAD), panels: out, bubbleAreas: areas, gaps };
}
