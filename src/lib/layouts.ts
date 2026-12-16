/**
 * Panel layouts. Each panel is a convex polygon in percent of the page's content area
 * (inside the margins), listed in reading order for right-to-left (classic manga) and
 * mirrored for left-to-right.
 *
 * - Slanted panels: quads with slanted edges.
 * - Bleed: points outside 0–100 reach past the margin to the page edge (clipped there).
 * - Inset: a small panel drawn on top of another one with a white border.
 *
 * Within each panel count the layouts are ordered by preference (the first one is the
 * default): large, full-width panels first, side-by-side panels last.
 */
export type Pt = [x: number, y: number];

export interface LayoutPanel {
  pts: Pt[];
  /** Drawn on top of the other panels with a white border. */
  inset?: boolean;
}

export interface Layout {
  id: string;
  panels: LayoutPanel[];
}

const T = 100 / 3;
/** Far enough outside the content area to reach past the page edge. */
const B0 = -10;
const B1 = 110;

const rect = (x: number, y: number, w: number, h: number): LayoutPanel => ({ pts: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]] });
const quad = (tl: Pt, tr: Pt, br: Pt, bl: Pt): LayoutPanel => ({ pts: [tl, tr, br, bl] });
const inset = (x: number, y: number, w: number, h: number): LayoutPanel => ({ ...rect(x, y, w, h), inset: true });

/** Full-width rows between dividers given as [y at left, y at right]. */
function rows(...dividers: [number, number][]): LayoutPanel[] {
  const edges: [number, number][] = [[0, 0], ...dividers, [100, 100]];
  return edges.slice(0, -1).map(([l0, r0], i) => {
    const [l1, r1] = edges[i + 1];
    return quad([0, l0], [100, r0], [100, r1], [0, l1]);
  });
}

export const LAYOUTS: Layout[] = [
  // 1
  { id: '1-splash', panels: [rect(0, 0, 100, 100)] },
  { id: '1-bleed', panels: [quad([B0, B0], [B1, B0], [B1, B1], [B0, B1])] },
  // 2
  { id: '2-rows', panels: rows([50, 50]) },
  { id: '2-slant', panels: rows([58, 42]) },
  { id: '2-bigtop', panels: rows([65, 65]) },
  { id: '2-bleed-top', panels: [quad([B0, B0], [B1, B0], [B1, 64], [B0, 64]), rect(0, 64, 100, 36)] },
  { id: '2-inset', panels: [rect(0, 0, 100, 100), inset(4, 68, 40, 28)] },
  { id: '2-cols', panels: [rect(50, 0, 50, 100), rect(0, 0, 50, 100)] },
  // 3
  { id: '3-rows', panels: rows([T, T], [2 * T, 2 * T]) },
  { id: '3-slant', panels: rows([30, 22], [62, 70]) },
  { id: '3-hero', panels: rows([20, 20], [78, 78]) },
  { id: '3-inset', panels: [rect(0, 0, 100, 68), inset(4, 40, 38, 24), rect(0, 68, 100, 32)] },
  { id: '3-top-wide', panels: [rect(0, 0, 100, 50), rect(50, 50, 50, 50), rect(0, 50, 50, 50)] },
  { id: '3-bottom-wide', panels: [rect(50, 0, 50, 45), rect(0, 0, 50, 45), rect(0, 45, 100, 55)] },
  { id: '3-tall-right', panels: [rect(55, 0, 45, 100), rect(0, 0, 55, 50), rect(0, 50, 55, 50)] },
  // 4
  { id: '4-rows', panels: rows([25, 25], [50, 50], [75, 75]) },
  { id: '4-slant', panels: rows([24, 30], [56, 48], [78, 72]) },
  { id: '4-hero-split', panels: [rect(0, 0, 100, 26), rect(0, 26, 100, 48), rect(50, 74, 50, 26), rect(0, 74, 50, 26)] },
  {
    id: '4-diagonal',
    panels: [rect(0, 0, 100, 24), quad([38, 24], [100, 24], [100, 76], [62, 76]), quad([0, 24], [38, 24], [62, 76], [0, 76]), rect(0, 76, 100, 24)],
  },
  { id: '4-inset', panels: [rect(0, 0, 100, 30), rect(0, 30, 100, 45), inset(4, 52, 32, 20), rect(0, 75, 100, 25)] },
  { id: '4-mixed', panels: [rect(0, 0, 100, 30), rect(45, 30, 55, 35), rect(0, 30, 45, 35), rect(0, 65, 100, 35)] },
  { id: '4-grid', panels: [rect(50, 0, 50, 50), rect(0, 0, 50, 50), rect(50, 50, 50, 50), rect(0, 50, 50, 50)] },
  { id: '4-tall-left', panels: [rect(45, 0, 55, T), rect(45, T, 55, T), rect(45, 2 * T, 55, T), rect(0, 0, 45, 100)] },
  // 5
  { id: '5-strips-inset', panels: [rect(0, 0, 100, 25), rect(0, 25, 100, 25), inset(4, 31, 30, 16), rect(0, 50, 100, 25), rect(0, 75, 100, 25)] },
  {
    id: '5-slant-split',
    panels: [quad([0, 0], [100, 0], [100, 20], [0, 26]), quad([0, 26], [100, 20], [100, 56], [0, 50]), quad([0, 50], [100, 56], [100, 76], [0, 76]), rect(50, 76, 50, 24), rect(0, 76, 50, 24)],
  },
  { id: '5-strips', panels: rows([20, 20], [40, 40], [60, 60], [80, 80]) },
  { id: '5-classic', panels: [rect(0, 0, 100, 28), rect(50, 28, 50, 36), rect(0, 28, 50, 36), rect(60, 64, 40, 36), rect(0, 64, 60, 36)] },
  { id: '5-center', panels: [rect(40, 0, 60, 34), rect(0, 0, 40, 34), rect(0, 34, 100, 30), rect(50, 64, 50, 36), rect(0, 64, 50, 36)] },
  // 6
  {
    id: '6-strips-inset',
    panels: [rect(0, 0, 100, 25), rect(0, 25, 100, 25), inset(4, 31, 28, 16), rect(0, 50, 100, 25), rect(0, 75, 100, 25), inset(4, 81, 28, 16)],
  },
  { id: '6-strips', panels: rows([100 / 6, 100 / 6], [T, T], [50, 50], [2 * T, 2 * T], [500 / 6, 500 / 6]) },
  { id: '6-mixed', panels: [rect(0, 0, 100, 25), rect(50, 25, 50, 25), rect(0, 25, 50, 25), rect(60, 50, 40, 25), rect(0, 50, 60, 25), rect(0, 75, 100, 25)] },
  { id: '6-grid', panels: [rect(50, 0, 50, T), rect(0, 0, 50, T), rect(50, T, 50, T), rect(0, T, 50, T), rect(50, 2 * T, 50, T), rect(0, 2 * T, 50, T)] },
  // 7
  {
    id: '7-dense',
    panels: [rect(50, 0, 50, 25), rect(0, 0, 50, 25), rect(0, 25, 100, 25), rect(66, 50, 34, 25), rect(33, 50, 33, 25), rect(0, 50, 33, 25), rect(0, 75, 100, 25)],
  },
];

export function layoutsFor(count: number): Layout[] {
  const list = LAYOUTS.filter((l) => l.panels.length === count);
  return list.length ? list : [genericLayout(count)];
}

/** Fallback for unusual panel counts: full-width rows. */
export function genericLayout(count: number): Layout {
  const panels: LayoutPanel[] = [];
  for (let i = 0; i < count; i++) panels.push(rect(0, (i * 100) / count, 100, 100 / count));
  return { id: `auto-${count}`, panels };
}

export function resolveLayout(layoutId: string, count: number): Layout {
  const l = LAYOUTS.find((x) => x.id === layoutId);
  if (l && l.panels.length === count) return l;
  return layoutsFor(count)[0];
}

export const PAGE_W = 1200;
export const PAGE_H = 1700;
export const MARGIN = 70;
export const GUTTER = 16;

export interface PxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface XY {
  x: number;
  y: number;
}

/** A panel on the page: its bounding box (clipped to the page), its outline and draw order flag. */
export interface PxPanel extends PxRect {
  poly: XY[];
  inset: boolean;
}

/** Moves every edge of a convex polygon inwards by `d` (negative = outwards). */
export function shrinkPolygon(poly: XY[], d: number): XY[] {
  const n = poly.length;
  const cx = poly.reduce((s, p) => s + p.x, 0) / n;
  const cy = poly.reduce((s, p) => s + p.y, 0) / n;
  // Offset line of each edge: point + direction.
  const lines = poly.map((a, i) => {
    const b = poly[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    let nx = -dy / len;
    let ny = dx / len;
    // Point the normal towards the centre.
    if ((cx - (a.x + b.x) / 2) * nx + (cy - (a.y + b.y) / 2) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    return { x: a.x + nx * d, y: a.y + ny * d, dx, dy };
  });
  return lines.map((l2, i) => {
    const l1 = lines[(i - 1 + n) % n];
    const den = l1.dx * l2.dy - l1.dy * l2.dx;
    if (Math.abs(den) < 1e-9) return { x: l2.x, y: l2.y };
    const t = ((l2.x - l1.x) * l2.dy - (l2.y - l1.y) * l2.dx) / den;
    return { x: l1.x + l1.dx * t, y: l1.y + l1.dy * t };
  });
}

function bbox(poly: XY[], clip: PxRect): PxRect {
  const x0 = Math.max(clip.x, Math.min(...poly.map((p) => p.x)));
  const y0 = Math.max(clip.y, Math.min(...poly.map((p) => p.y)));
  const x1 = Math.min(clip.x + clip.w, Math.max(...poly.map((p) => p.x)));
  const y1 = Math.min(clip.y + clip.h, Math.max(...poly.map((p) => p.y)));
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

export function panelRects(layout: Layout, dir: 'rtl' | 'ltr'): PxPanel[] {
  const cw = PAGE_W - 2 * MARGIN;
  const ch = PAGE_H - 2 * MARGIN;
  const page = { x: 0, y: 0, w: PAGE_W, h: PAGE_H };
  return layout.panels.map((p) => {
    const raw = p.pts.map(([x, y]) => ({ x: MARGIN + ((dir === 'ltr' ? 100 - x : x) / 100) * cw, y: MARGIN + (y / 100) * ch }));
    const poly = shrinkPolygon(raw, GUTTER / 2);
    return { ...bbox(poly, page), poly, inset: !!p.inset };
  });
}

/** Panel outlines in a 100 × (100·ratio) box, for layout icons (bleed clamped to the box). */
export function layoutIconPolys(layout: Layout, ratio: number, gap: number): XY[][] {
  return layout.panels.map((p) =>
    shrinkPolygon(
      p.pts.map(([x, y]) => ({ x: Math.min(100, Math.max(0, x)), y: Math.min(100, Math.max(0, y)) * ratio })),
      gap,
    ),
  );
}

export function pointInPolygon(x: number, y: number, poly: XY[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Index of the panel at a point; insets lie on top and win. -1 if none. */
export function panelAt(panels: PxPanel[], x: number, y: number): number {
  const order = panels.map((p, i) => ({ p, i })).sort((a, b) => Number(b.p.inset) - Number(a.p.inset));
  return order.find(({ p }) => pointInPolygon(x, y, p.poly))?.i ?? -1;
}

const RATIOS: [string, number][] = [
  ['4:1', 4], ['21:9', 21 / 9], ['16:9', 16 / 9], ['3:2', 1.5], ['4:3', 4 / 3], ['5:4', 1.25], ['1:1', 1],
  ['4:5', 0.8], ['3:4', 0.75], ['2:3', 2 / 3], ['9:16', 9 / 16], ['1:4', 0.25],
];

export function nearestAspect(w: number, h: number): string {
  const r = w / h;
  let best = RATIOS[0];
  for (const cand of RATIOS) if (Math.abs(Math.log(cand[1] / r)) < Math.abs(Math.log(best[1] / r))) best = cand;
  return best[0];
}
