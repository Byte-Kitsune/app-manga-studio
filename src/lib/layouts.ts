/**
 * Panel layouts. Rectangles in percent of the page area, in reading order
 * for right-to-left (classic manga). Mirrored for left-to-right.
 */
export type Rect = [x: number, y: number, w: number, h: number];

export interface Layout {
  id: string;
  name: string;
  rects: Rect[];
}

const T = 100 / 3;

export const LAYOUTS: Layout[] = [
  { id: '1-splash', name: 'Splash', rects: [[0, 0, 100, 100]] },
  { id: '2-rows', name: '2 rows', rects: [[0, 0, 100, 50], [0, 50, 100, 50]] },
  { id: '2-bigtop', name: 'Large top', rects: [[0, 0, 100, 65], [0, 65, 100, 35]] },
  { id: '2-cols', name: '2 columns', rects: [[50, 0, 50, 100], [0, 0, 50, 100]] },
  { id: '3-rows', name: '3 rows', rects: [[0, 0, 100, T], [0, T, 100, T], [0, 2 * T, 100, T]] },
  { id: '3-top-wide', name: 'Wide top', rects: [[0, 0, 100, 50], [50, 50, 50, 50], [0, 50, 50, 50]] },
  { id: '3-tall-right', name: 'Tall right', rects: [[55, 0, 45, 100], [0, 0, 55, 50], [0, 50, 55, 50]] },
  { id: '3-bottom-wide', name: 'Wide bottom', rects: [[50, 0, 50, 45], [0, 0, 50, 45], [0, 45, 100, 55]] },
  { id: '4-grid', name: 'Grid', rects: [[50, 0, 50, 50], [0, 0, 50, 50], [50, 50, 50, 50], [0, 50, 50, 50]] },
  { id: '4-rows', name: '4 rows', rects: [[0, 0, 100, 25], [0, 25, 100, 25], [0, 50, 100, 25], [0, 75, 100, 25]] },
  { id: '4-mixed', name: 'Mixed', rects: [[0, 0, 100, 30], [45, 30, 55, 35], [0, 30, 45, 35], [0, 65, 100, 35]] },
  { id: '4-tall-left', name: 'Tall left', rects: [[45, 0, 55, T], [45, T, 55, T], [45, 2 * T, 55, T], [0, 0, 45, 100]] },
  {
    id: '5-classic', name: 'Classic',
    rects: [[0, 0, 100, 28], [50, 28, 50, 36], [0, 28, 50, 36], [60, 64, 40, 36], [0, 64, 60, 36]],
  },
  {
    id: '5-center', name: 'Wide middle',
    rects: [[40, 0, 60, 34], [0, 0, 40, 34], [0, 34, 100, 30], [50, 64, 50, 36], [0, 64, 50, 36]],
  },
  {
    id: '6-grid', name: '3×2 grid',
    rects: [[50, 0, 50, T], [0, 0, 50, T], [50, T, 50, T], [0, T, 50, T], [50, 2 * T, 50, T], [0, 2 * T, 50, T]],
  },
  {
    id: '6-mixed', name: 'Mixed',
    rects: [[0, 0, 100, 25], [50, 25, 50, 25], [0, 25, 50, 25], [60, 50, 40, 25], [0, 50, 60, 25], [0, 75, 100, 25]],
  },
  {
    id: '7-dense', name: 'Dense',
    rects: [[50, 0, 50, 25], [0, 0, 50, 25], [0, 25, 100, 25], [66, 50, 34, 25], [33, 50, 33, 25], [0, 50, 33, 25], [0, 75, 100, 25]],
  },
];

export function layoutsFor(count: number): Layout[] {
  const list = LAYOUTS.filter((l) => l.rects.length === count);
  return list.length ? list : [genericLayout(count)];
}

export function genericLayout(count: number): Layout {
  const rows = Math.ceil(count / 2);
  const rects: Rect[] = [];
  for (let i = 0; i < count; i++) {
    const row = Math.floor(i / 2);
    const inRow = Math.min(2, count - row * 2);
    const col = i % 2;
    const w = 100 / inRow;
    rects.push([100 - (col + 1) * w, (row * 100) / rows, w, 100 / rows]);
  }
  return { id: `auto-${count}`, name: 'Automatic', rects };
}

export function resolveLayout(layoutId: string, count: number): Layout {
  const l = LAYOUTS.find((x) => x.id === layoutId);
  if (l && l.rects.length === count) return l;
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

export function panelRects(layout: Layout, dir: 'rtl' | 'ltr'): PxRect[] {
  const cw = PAGE_W - 2 * MARGIN;
  const ch = PAGE_H - 2 * MARGIN;
  return layout.rects.map(([x, y, w, h]) => {
    const xx = dir === 'ltr' ? 100 - x - w : x;
    return {
      x: MARGIN + (xx / 100) * cw + GUTTER / 2,
      y: MARGIN + (y / 100) * ch + GUTTER / 2,
      w: (w / 100) * cw - GUTTER,
      h: (h / 100) * ch - GUTTER,
    };
  });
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
