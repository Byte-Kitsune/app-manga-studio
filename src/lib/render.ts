import type { Chapter, Dialogue, Page, Project } from '../types';
import { imageElement } from './api';
import { PAGE_H, PAGE_W, panelRects, resolveLayout, shrinkPolygon, type PxPanel, type PxRect, type XY } from './layouts';
import { t } from '../i18n';
import { findSnapshot, statusGroups } from './projectOps';
import { GAP_FOR_BUBBLES, SLICE_H, STRIP_W, stripGeometry, type StripGeometry } from './strip';

export interface BubbleHit {
  panelIndex: number;
  dialogueId: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  /** System windows are rectangles; everything else is hit-tested as an ellipse. */
  shape: 'ellipse' | 'rect';
}

/** A speaker marker in the editor (pixel position, for dragging). */
export interface MarkerHit {
  panelIndex: number;
  characterId: string;
  x: number;
  y: number;
  r: number;
}

export interface RenderResult {
  panels: PxPanel[];
  bubbles: BubbleHit[];
  markers: MarkerHit[];
}

export interface RenderOptions {
  dir: 'rtl' | 'ltr';
  editorMarks: boolean;
  selectedPanelId?: string;
  overridePos?: Map<string, { x: number; y: number }>;
  /** Speaker marker positions while dragging, keyed `panelId:characterId`. */
  overrideMarkers?: Map<string, { x: number; y: number }>;
}

/** Dialogue kinds whose bubble points at its speaker. */
const POINTING: Dialogue['kind'][] = ['speech', 'shout', 'thought'];

/** Speakers with a pointing bubble in this panel, in order of appearance. */
function panelSpeakers(pn: Page['panels'][number]): string[] {
  const ids: string[] = [];
  for (const d of pn.dialogue) if (d.speakerId && POINTING.includes(d.kind) && !ids.includes(d.speakerId)) ids.push(d.speakerId);
  return ids;
}

/** Placeholder marker spot for a speaker without a stored position (editor only). */
function ghostSpot(index: number, count: number): { x: number; y: number } {
  return { x: (index + 1) / (count + 1), y: 0.45 };
}

export type PageImages = Map<string, HTMLImageElement | null>;

/** Loads the images of all panels; `onProgress` gets a copy of the map after each one. */
export async function loadPageImages(page: Page, onProgress?: (images: PageImages) => void): Promise<PageImages> {
  const map: PageImages = new Map();
  await Promise.all(
    page.panels.map(async (pn) => {
      const img = pn.images.find((i) => i.id === pn.selectedImageId) ?? pn.sketch;
      if (!img) return;
      map.set(img.id, await imageElement(img));
      onProgress?.(new Map(map));
    }),
  );
  return map;
}

export async function ensureFonts(): Promise<void> {
  try {
    await Promise.all([
      document.fonts.load('700 24px "Comic Neue"'),
      document.fonts.load('48px "Bangers"'),
      document.fonts.load('700 22px "Cinzel"'),
      document.fonts.load('500 19px "Space Grotesk"'),
      document.fonts.load('700 19px "Space Grotesk"'),
    ]);
  } catch {
    /* fall back to the default font */
  }
}

/** Solid panel: black, white, or black with a jagged white impact flash across it. */
function drawFill(ctx: CanvasRenderingContext2D, fill: NonNullable<Page['panels'][number]['fill']>, r: PxRect, colour: boolean) {
  ctx.fillStyle = fill === 'white' ? '#fff' : '#000';
  ctx.fillRect(r.x, r.y, r.w, r.h);
  if (fill === 'structure') {
    // In colour the structure lines glow pale gold, like Worldsight in the panels.
    drawStructure(ctx, r, colour ? '#f0cf7a' : '#fff');
    return;
  }
  if (fill !== 'impact') return;
  // Deterministic zigzag (no randomness, so the page looks the same on every render).
  const pts: XY[] = [];
  const steps = 9;
  for (let i = 0; i <= steps; i++) {
    const tx = i / steps;
    const wobble = (i % 2 ? -1 : 1) * (0.12 + ((i * 37) % 5) * 0.03);
    pts.push({ x: r.x + tx * r.w, y: r.y + r.h * (0.62 - tx * 0.24 + wobble * 0.35) });
  }
  ctx.save();
  ctx.strokeStyle = '#fff';
  ctx.lineJoin = 'miter';
  ctx.shadowColor = '#fff';
  ctx.shadowBlur = 18;
  for (const [width, alpha] of [[9, 0.25], [3.5, 1]] as const) {
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.beginPath();
    pts.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
  }
  ctx.restore();
}

/** Faint concentric rings and radiating lines on black – the structure behind everything. */
function drawStructure(ctx: CanvasRenderingContext2D, r: PxRect, ink: string) {
  const cx = r.x + r.w / 2;
  const cy = r.y + r.h * 0.46;
  const maxR = Math.hypot(r.w, r.h) * 0.6;
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1.2;
  // Rings: closer together near the centre, fading outwards.
  for (let i = 1; i <= 14; i++) {
    const rad = maxR * (i / 14) ** 1.6;
    ctx.globalAlpha = 0.22 * (1 - i / 16);
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Rays, every third one a little longer and brighter.
  for (let k = 0; k < 36; k++) {
    const a = (k / 36) * Math.PI * 2;
    const long = k % 3 === 0;
    ctx.globalAlpha = long ? 0.16 : 0.08;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * maxR * 0.04, cy + Math.sin(a) * maxR * 0.04);
    ctx.lineTo(cx + Math.cos(a) * maxR * (long ? 0.9 : 0.55), cy + Math.sin(a) * maxR * (long ? 0.9 : 0.55));
    ctx.stroke();
  }
  // A few small diamonds where rays cross rings.
  ctx.fillStyle = ink;
  for (const [k, i] of [[0, 5], [6, 7], [12, 4], [21, 8], [27, 6], [33, 9]] as const) {
    const a = (k / 36) * Math.PI * 2;
    const rad = maxR * (i / 14) ** 1.6;
    const x = cx + Math.cos(a) * rad;
    const y = cy + Math.sin(a) * rad;
    ctx.globalAlpha = 0.3;
    ctx.beginPath();
    ctx.moveTo(x, y - 4);
    ctx.lineTo(x + 4, y);
    ctx.lineTo(x, y + 4);
    ctx.lineTo(x - 4, y);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

function polyPath(ctx: CanvasRenderingContext2D, poly: XY[]) {
  ctx.beginPath();
  poly.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxW && line) {
      lines.push(line);
      line = w;
    } else line = test;
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

function defaultPos(i: number, dir: 'rtl' | 'ltr', kind: Dialogue['kind'], strip = false): { x: number; y: number } {
  // Lower middle: the upper area is where speech bubbles start.
  if (kind === 'system') return { x: 0.5, y: 0.62 };
  // Webtoon panels mostly have one big figure in the middle: keep bubbles in the corners, off the face.
  if (strip && kind !== 'narration' && kind !== 'broadcast') return [{ x: 0.2, y: 0.12 }, { x: 0.8, y: 0.12 }, { x: 0.8, y: 0.86 }][i % 3];
  if (kind === 'narration' || kind === 'broadcast') return { x: dir === 'rtl' ? 0.8 : 0.2, y: 0.1 + i * 0.16 };
  const col = i % 3;
  const row = Math.floor(i / 3);
  return {
    x: dir === 'rtl' ? 0.76 - col * 0.27 : 0.24 + col * 0.27,
    y: 0.16 + row * 0.3 + col * 0.07,
  };
}

/** Text layout and outer size of a bubble (also used to place a chained bubble before drawing it). */
function measureBubble(ctx: CanvasRenderingContext2D, d: Dialogue, rect: PxRect) {
  const shout = d.kind === 'shout';
  const broadcast = d.kind === 'broadcast';
  const fontSize = shout ? 27 : broadcast ? 20 : 23;
  // Broadcasts (loudspeaker, radio) use a technical italic face, so they never read as a character speaking.
  const font = broadcast ? `italic 700 ${fontSize}px "Space Grotesk", sans-serif` : `700 ${fontSize}px "Comic Neue", "Comic Sans MS", sans-serif`;
  ctx.font = font;
  const maxW = Math.max(120, Math.min(rect.w * 0.42, 270));
  const text = shout ? d.text.toUpperCase() : d.text;
  const lines = wrap(ctx, text, maxW);
  const lh = fontSize * 1.18;
  const tw = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const th = lines.length * lh;
  const boxed = d.kind === 'narration' || broadcast;
  const rx = boxed ? tw / 2 + (broadcast ? 20 : 16) : (tw / 2 + 14) * 1.2;
  const ry = boxed ? th / 2 + (broadcast ? 14 : 12) : (th / 2 + 12) * 1.3;
  return { font, fontSize, lines, lh, th, rx, ry };
}

/**
 * `target`: where the tail / thought circles point (speaker marker or, for off-panel speakers, the panel edge).
 * `noTail`: plain bubble – the speaker is obvious (alone in the panel) or the bubble is chained to the previous one.
 */
function drawBubble(
  ctx: CanvasRenderingContext2D,
  d: Dialogue,
  cx: number,
  cy: number,
  rect: PxRect,
  clamp: boolean,
  target: { x: number; y: number } | null = null,
  noTail = false,
): { cx: number; cy: number; rx: number; ry: number } {
  const shout = d.kind === 'shout';
  const broadcast = d.kind === 'broadcast';
  const { font, fontSize, lines, lh, th, rx, ry } = measureBubble(ctx, d, rect);
  ctx.font = font;
  if (clamp) {
    const pad = 10;
    const ex = rx * (shout ? 1.18 : 1);
    const ey = ry * (shout ? 1.18 : 1);
    cx = Math.min(Math.max(cx, rect.x + ex + pad), rect.x + rect.w - ex - pad);
    cy = Math.min(Math.max(cy, rect.y + ey + pad), rect.y + rect.h - ey - pad);
  }
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#000';
  ctx.fillStyle = '#fff';

  if (broadcast) {
    // Box with cut corners, a double outline and a lightning tail up towards the (unseen) speaker.
    const c = 10;
    const box = new Path2D();
    box.moveTo(cx - rx + c, cy - ry);
    box.lineTo(cx + rx - c, cy - ry);
    box.lineTo(cx + rx, cy - ry + c);
    box.lineTo(cx + rx, cy + ry - c);
    box.lineTo(cx + rx - c, cy + ry);
    box.lineTo(cx - rx + c, cy + ry);
    box.lineTo(cx - rx, cy + ry - c);
    box.lineTo(cx - rx, cy - ry + c);
    box.closePath();
    const bolt = new Path2D();
    const bx = cx - rx * 0.55;
    const by = cy - ry;
    bolt.moveTo(bx - 9, by + 2);
    bolt.lineTo(bx - 22, by - 16);
    bolt.lineTo(bx - 12, by - 17);
    bolt.lineTo(bx - 26, by - 38);
    bolt.lineTo(bx + 4, by - 12);
    bolt.lineTo(bx - 6, by - 11);
    bolt.lineTo(bx + 9, by + 2);
    bolt.closePath();
    ctx.lineJoin = 'miter';
    ctx.lineWidth = 6;
    ctx.stroke(bolt);
    ctx.stroke(box);
    ctx.fill(bolt);
    ctx.fill(box);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.rect(cx - rx + 6, cy - ry + 6, rx * 2 - 12, ry * 2 - 12);
    ctx.stroke();
  } else if (d.kind === 'narration') {
    ctx.beginPath();
    ctx.rect(cx - rx, cy - ry, rx * 2, ry * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    const body = new Path2D();
    if (shout) {
      const spikes = 22;
      for (let k = 0; k <= spikes * 2; k++) {
        const a = (k / (spikes * 2)) * Math.PI * 2;
        const f = k % 2 === 0 ? 1.18 : 0.98;
        const px = cx + Math.cos(a) * rx * f;
        const py = cy + Math.sin(a) * ry * f;
        if (k === 0) body.moveTo(px, py);
        else body.lineTo(px, py);
      }
      body.closePath();
    } else {
      body.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    }
    let tail: Path2D | null = null;
    // Direction towards the speaker marker: tail and thought circles leave the bubble on that side.
    const aim = target && Math.hypot(target.x - cx, target.y - cy) > 1 ? Math.atan2(target.y - cy, target.x - cx) : null;
    if (noTail) {
      // No tail.
    } else if ((d.kind === 'speech' || d.kind === 'shout') && aim !== null) {
      const f = shout ? 1.05 : 0.9;
      const ex = cx + Math.cos(aim) * rx * f;
      const ey = cy + Math.sin(aim) * ry * f;
      const dist = Math.hypot(target!.x - ex, target!.y - ey);
      const len = Math.max(22, Math.min(dist - 16, 110));
      const w = Math.min(rx, ry) * 0.32;
      const px = Math.cos(aim + Math.PI / 2) * w;
      const py = Math.sin(aim + Math.PI / 2) * w;
      tail = new Path2D();
      tail.moveTo(ex + px, ey + py);
      tail.lineTo(ex + Math.cos(aim) * len, ey + Math.sin(aim) * len);
      tail.lineTo(ex - px, ey - py);
      tail.closePath();
    } else if (d.kind === 'speech' || d.kind === 'shout') {
      const tx = cx + (rect.x + rect.w / 2 - cx) * 0.25;
      const ty = cy + ry * (shout ? 1.18 : 1) + 40;
      tail = new Path2D();
      tail.moveTo(cx - rx * 0.18, cy + ry * 0.7);
      tail.lineTo(tx, ty);
      tail.lineTo(cx + rx * 0.12, cy + ry * 0.75);
      tail.closePath();
    }
    // Double-width stroke, then fill white: gives a clean outline with no seam at the tail
    ctx.lineWidth = 6;
    ctx.lineJoin = 'round';
    if (d.kind === 'thought') ctx.setLineDash([10, 7]);
    if (tail) ctx.stroke(tail);
    ctx.stroke(body);
    ctx.setLineDash([]);
    if (tail) ctx.fill(tail);
    ctx.fill(body);
    if (d.kind === 'thought' && !noTail) {
      // The little circles lead towards the thinker's marker, or else towards the middle of the panel.
      const side = rect.x + rect.w / 2 >= cx ? 1 : -1;
      const steps: [number, number, number][] =
        aim !== null
          ? [
              [cx + Math.cos(aim) * (rx + 16), cy + Math.sin(aim) * (ry + 16), 9],
              [cx + Math.cos(aim) * (rx + 38), cy + Math.sin(aim) * (ry + 38), 6],
            ]
          : [
              [cx + rx * 0.3 * side, cy + ry * 1.25, 9],
              [cx + rx * 0.45 * side, cy + ry * 1.55, 6],
            ];
      ctx.lineWidth = 3;
      for (const [ox, oy, r] of steps) {
        ctx.beginPath();
        ctx.arc(ox, oy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
  }

  ctx.fillStyle = '#000';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((l, i) => ctx.fillText(l, cx, cy - th / 2 + lh * (i + 0.5)));
  return { cx, cy, rx, ry };
}

type Ellipse = { cx: number; cy: number; rx: number; ry: number };

/** Point on the ellipse outline in the direction of (dx, dy), pulled `inset` px inwards. */
function ellipseEdge(e: Ellipse, dx: number, dy: number, inset: number): XY {
  const a = Math.atan2(dy, dx);
  const k = 1 / Math.hypot(Math.cos(a) / e.rx, Math.sin(a) / e.ry);
  return { x: e.cx + Math.cos(a) * (k - inset), y: e.cy + Math.sin(a) * (k - inset) };
}

/**
 * Joins a chained bubble to the previous one: speech gets a narrow white bridge whose sides continue the
 * outlines, thoughts a small circle between the two clouds, narration boxes simply sit close together.
 */
function drawChainLink(ctx: CanvasRenderingContext2D, kind: Dialogue['kind'], a: Ellipse, b: Ellipse) {
  if (kind === 'narration' || kind === 'broadcast') return;
  const dx = b.cx - a.cx;
  const dy = b.cy - a.cy;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;
  if (kind === 'thought') {
    const p = ellipseEdge(a, dx, dy, -2);
    const q = ellipseEdge(b, -dx, -dy, -2);
    const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    if (Math.hypot(q.x - p.x, q.y - p.y) < 14) return;
    ctx.save();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#000';
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(m.x, m.y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    return;
  }
  const p = ellipseEdge(a, dx, dy, 6);
  const q = ellipseEdge(b, -dx, -dy, 6);
  const nx = (-dy / len) * 10;
  const ny = (dx / len) * 10;
  ctx.save();
  ctx.fillStyle = '#fff';
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(p.x + nx, p.y + ny);
  ctx.lineTo(q.x + nx, q.y + ny);
  ctx.lineTo(q.x - nx, q.y - ny);
  ctx.lineTo(p.x - nx, p.y - ny);
  ctx.closePath();
  ctx.fill();
  // Only the long sides: the bridge flows into both bubbles without a seam.
  ctx.beginPath();
  ctx.moveTo(p.x + nx, p.y + ny);
  ctx.lineTo(q.x + nx, q.y + ny);
  ctx.moveTo(p.x - nx, p.y - ny);
  ctx.lineTo(q.x - nx, q.y - ny);
  ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------- system windows

const SYS_TITLE_FONT = '"Cinzel", "Times New Roman", serif';
const SYS_BODY_FONT = '"Space Grotesk", "DejaVu Sans", sans-serif';

type SysLine =
  | { type: 'group'; text: string }
  | { type: 'pair'; label: string; value: string; hidden: boolean }
  | { type: 'inline'; items: { label: string; value: string; hidden: boolean }[] }
  | { type: 'text'; text: string };

/** Groups whose labels are all short (STR, AGI…) are laid out inline, several per row. */
const isInlineGroup = (labels: string[]) => labels.length > 1 && labels.every((l) => l.length <= 4);

function systemLines(project: Project, d: Dialogue): SysLine[] {
  const lines: SysLine[] = [];
  const ref = d.system?.status;
  const found = ref && findSnapshot(project, ref.characterId, ref.snapshotId);
  if (found) {
    for (const g of statusGroups(found.s, ref!.full)) {
      if (g.group.trim()) lines.push({ type: 'group', text: g.group.trim() });
      if (isInlineGroup(g.fields.map((f) => f.label.trim()))) {
        lines.push({ type: 'inline', items: g.fields.map((f) => ({ label: f.label.trim(), value: f.value.trim(), hidden: f.hidden })) });
      } else {
        for (const f of g.fields) lines.push({ type: 'pair', label: f.label.trim(), value: f.value.trim(), hidden: f.hidden });
      }
    }
  }
  for (const raw of d.text.split('\n')) if (raw.trim() || lines.length) lines.push({ type: 'text', text: raw.trim() });
  while (lines.length && lines[lines.length - 1].type === 'text' && !(lines[lines.length - 1] as { text: string }).text) lines.pop();
  return lines;
}

interface SysPalette {
  fill: string;
  ink: string;
  soft: string;
  glow: string;
}

const SYS_PALETTES: Record<'light' | 'dark', SysPalette> = {
  // Semi-transparent, so the artwork shows through; the halo keeps it readable on busy ink.
  light: { fill: 'rgba(255,255,255,0.78)', ink: '#0b0b0b', soft: 'rgba(0,0,0,0.42)', glow: 'rgba(255,255,255,0.95)' },
  dark: { fill: 'rgba(12,12,18,0.72)', ink: '#ffffff', soft: 'rgba(255,255,255,0.5)', glow: 'rgba(0,0,0,0.6)' },
};

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function diamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, filled = true) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();
  if (filled) ctx.fill();
  else ctx.stroke();
}

/** A scroll that runs along the x axis from the corner and curls back inwards. */
function curl(ctx: CanvasRenderingContext2D, len: number) {
  ctx.beginPath();
  ctx.moveTo(13, 6);
  ctx.lineTo(len - 9, 6);
  ctx.bezierCurveTo(len - 1, 6, len + 1, 15, len - 6, 15);
  ctx.bezierCurveTo(len - 11, 15, len - 12, 9.5, len - 7.5, 9.8);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(len - 6.5, 12.2, 1.4, 0, Math.PI * 2);
  ctx.fill();
}

/** Filigree for the top-left corner; other corners are mirrored with transforms. */
function cornerOrnament(ctx: CanvasRenderingContext2D, len: number) {
  diamond(ctx, 6, 6, 5.5);
  ctx.lineWidth = 1.4;
  curl(ctx, len);
  ctx.save();
  ctx.transform(0, 1, 1, 0, 0, 0); // mirror across the diagonal: same scroll down the left edge
  curl(ctx, len * 0.7);
  ctx.restore();
}

/**
 * Fantasy-style system window: semi-transparent body with a soft halo, double frame,
 * filigree corners, a title flanked by ornamental rules and dotted leaders between labels
 * and values. Hidden status fields (only in the "full" view) are marked with ◆.
 */
function drawSystemWindow(
  ctx: CanvasRenderingContext2D,
  project: Project,
  d: Dialogue,
  cx: number,
  cy: number,
  rect: PxRect,
  clamp: boolean,
): { cx: number; cy: number; rx: number; ry: number } {
  const pal = SYS_PALETTES[d.system?.style === 'dark' ? 'dark' : 'light'];
  const fs = 19;
  const lh = fs * 1.5;
  const padX = 30;
  const maxW = Math.max(240, Math.min(rect.w * 0.82, 480)) - padX * 2;
  const body = (weight: number, size = fs) => `${weight} ${size}px ${SYS_BODY_FONT}`;
  const head = (weight: number, size: number) => `${weight} ${size}px ${SYS_TITLE_FONT}`;
  const title = (d.system?.title || 'Status').trim();
  const titleFs = 22;
  const groupFs = 14;

  // ---- layout
  type Row =
    | { kind: 'group'; text: string }
    | { kind: 'pair'; label: string; value: string; hidden: boolean }
    | { kind: 'grid'; cells: string[]; colW: number }
    | { kind: 'text'; text: string };
  const rows: Row[] = [];
  const widths: number[] = [];
  for (const l of systemLines(project, d)) {
    if (l.type === 'group') {
      ctx.font = head(700, groupFs);
      rows.push({ kind: 'group', text: l.text.toUpperCase() });
      widths.push(ctx.measureText(l.text.toUpperCase()).width + 40);
    } else if (l.type === 'pair') {
      const label = `${l.hidden ? '◆ ' : ''}${l.label}`;
      ctx.font = body(500);
      const lw = ctx.measureText(label).width;
      ctx.font = body(700);
      rows.push({ kind: 'pair', label, value: l.value, hidden: l.hidden });
      widths.push(lw + ctx.measureText(l.value).width + (l.value ? 36 : 0));
    } else if (l.type === 'text') {
      ctx.font = body(500);
      for (const w of wrap(ctx, l.text, maxW)) {
        rows.push({ kind: 'text', text: w });
        widths.push(ctx.measureText(w).width);
      }
    } else {
      ctx.font = body(500);
      const cells = l.items.map((it) => `${it.hidden ? '◆' : ''}${it.label} ${it.value}`);
      const colW = Math.max(...cells.map((c) => ctx.measureText(c).width)) + fs;
      const maxPerRow = Math.max(1, Math.floor((maxW + fs) / colW));
      // Balance the rows (7 attributes → 4 + 3 instead of 5 + 2).
      const perRow = Math.ceil(cells.length / Math.ceil(cells.length / maxPerRow));
      for (let i = 0; i < cells.length; i += perRow) {
        rows.push({ kind: 'grid', cells: cells.slice(i, i + perRow), colW });
        widths.push(perRow * colW - fs);
      }
    }
  }
  ctx.font = head(700, titleFs);
  const titleW = ctx.measureText(title.toUpperCase()).width + title.length * 1.5;
  const innerW = Math.min(maxW, Math.max(titleW + 70, ...widths, 190));
  const w = innerW + padX * 2;
  const headH = titleFs * 2.3;
  const rowH = (r: Row) => (r.kind === 'group' ? lh * 1.05 : lh);
  const bodyH = rows.reduce((n, r) => n + rowH(r), 0);
  const h = headH + (rows.length ? bodyH + 24 : 6);

  let rx = w / 2;
  let ry = h / 2;
  if (clamp) {
    cx = Math.min(Math.max(cx, rect.x + rx + 12), rect.x + rect.w - rx - 12);
    cy = Math.min(Math.max(cy, rect.y + ry + 12), rect.y + rect.h - ry - 12);
  }
  const x = cx - rx;
  const y = cy - ry;

  ctx.save();
  // ---- body with halo
  ctx.shadowColor = pal.glow;
  ctx.shadowBlur = 16;
  roundRectPath(ctx, x, y, w, h, 7);
  ctx.fillStyle = pal.fill;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';

  // ---- double frame
  ctx.strokeStyle = pal.ink;
  ctx.fillStyle = pal.ink;
  ctx.lineWidth = 2.2;
  roundRectPath(ctx, x, y, w, h, 7);
  ctx.stroke();
  ctx.lineWidth = 0.9;
  roundRectPath(ctx, x + 5, y + 5, w - 10, h - 10, 4);
  ctx.stroke();

  // ---- corner filigree
  const len = Math.min(54, w * 0.16);
  for (const [sx, sy, ox, oy] of [
    [1, 1, x, y],
    [-1, 1, x + w, y],
    [1, -1, x, y + h],
    [-1, -1, x + w, y + h],
  ]) {
    ctx.save();
    ctx.translate(ox, oy);
    ctx.scale(sx, sy);
    cornerOrnament(ctx, len);
    ctx.restore();
  }

  // ---- title with flanking rules
  const ty = y + headH * 0.52;
  ctx.font = head(700, titleFs);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '1.5px';
  ctx.fillText(title.toUpperCase(), cx, ty + 1);
  if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = '0px';
  const gap = titleW / 2 + 14;
  const ruleEnd = x + padX + len * 0.55;
  if (cx - gap - 10 > ruleEnd) {
    ctx.lineWidth = 1.2;
    for (const dir of [-1, 1]) {
      const inner = cx + dir * gap;
      const outer = dir < 0 ? ruleEnd : x + w - (ruleEnd - x);
      ctx.beginPath();
      ctx.moveTo(inner + dir * 8, ty);
      ctx.lineTo(outer, ty);
      ctx.stroke();
      diamond(ctx, inner, ty, 3.6);
      diamond(ctx, outer, ty, 2.2);
    }
  }
  // divider under the title
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = pal.soft;
  ctx.beginPath();
  ctx.moveTo(x + padX, y + headH - 2);
  ctx.lineTo(x + w - padX, y + headH - 2);
  ctx.stroke();
  ctx.strokeStyle = pal.ink;
  diamond(ctx, cx, y + headH - 2, 3);

  // ---- body rows
  let ry0 = y + headH + 10;
  const left = x + padX;
  const right = x + w - padX;
  for (const r of rows) {
    const mid = ry0 + rowH(r) / 2;
    ctx.textBaseline = 'middle';
    if (r.kind === 'group') {
      ctx.font = head(700, groupFs);
      ctx.textAlign = 'left';
      ctx.fillText(r.text, left, mid + 3);
      const tw = ctx.measureText(r.text).width;
      ctx.lineWidth = 0.8;
      ctx.strokeStyle = pal.soft;
      ctx.beginPath();
      ctx.moveTo(left + tw + 10, mid + 3);
      ctx.lineTo(right - 8, mid + 3);
      ctx.stroke();
      ctx.strokeStyle = pal.ink;
      diamond(ctx, right - 4, mid + 3, 2.4);
    } else if (r.kind === 'pair') {
      ctx.font = body(500);
      ctx.textAlign = 'left';
      ctx.fillText(r.label, left, mid);
      const lw = ctx.measureText(r.label).width;
      if (r.value) {
        ctx.font = body(700);
        ctx.textAlign = 'right';
        ctx.fillText(r.value, right, mid);
        const vw = ctx.measureText(r.value).width;
        // dotted leader
        ctx.save();
        ctx.strokeStyle = pal.soft;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([1.2, 4.5]);
        ctx.beginPath();
        ctx.moveTo(left + lw + 8, mid + 5);
        ctx.lineTo(right - vw - 8, mid + 5);
        ctx.stroke();
        ctx.restore();
      }
    } else if (r.kind === 'grid') {
      ctx.font = body(500);
      ctx.textAlign = 'left';
      r.cells.forEach((c, i) => {
        const [label, ...rest] = c.split(' ');
        const cxl = left + i * r.colW;
        ctx.font = body(500);
        ctx.fillText(label, cxl, mid);
        const lw = ctx.measureText(`${label} `).width;
        ctx.font = body(700);
        ctx.fillText(rest.join(' '), cxl + lw, mid);
      });
    } else {
      ctx.font = body(500);
      ctx.textAlign = 'center';
      ctx.fillText(r.text, cx, mid);
    }
    ry0 += rowH(r);
  }

  // ---- bottom ornament
  ctx.fillStyle = pal.fill;
  ctx.fillRect(cx - 16, y + h - 3, 32, 6);
  ctx.fillStyle = pal.ink;
  diamond(ctx, cx, y + h, 4.5);
  ctx.lineWidth = 1.1;
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(cx + dir * 7, y + h);
    ctx.bezierCurveTo(cx + dir * 14, y + h - 7, cx + dir * 22, y + h - 6, cx + dir * 24, y + h - 1);
    ctx.stroke();
  }
  ctx.restore();
  rx = w / 2;
  ry = h / 2;
  return { cx, cy, rx, ry };
}

/**
 * Draws a single system window onto `canvas` (for previews outside a page) and returns the
 * canvas height in pixels. Two passes: measure, then resize and draw.
 */
export function renderSystemWindow(canvas: HTMLCanvasElement, project: Project, d: Dialogue, width: number): number {
  const margin = 12;
  const area: PxRect = { x: 0, y: 0, w: (width - margin * 2) / 0.8, h: 4000 };
  canvas.width = width;
  canvas.height = 4000;
  let ctx = canvas.getContext('2d')!;
  const { ry } = drawSystemWindow(ctx, project, d, width / 2, 2000, area, false);
  const height = Math.ceil(ry * 2 + margin * 2);
  canvas.height = height;
  ctx = canvas.getContext('2d')!;
  // Ink-like backdrop (hatching + a dark shape), so the transparency and halo are visible.
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#000';
  ctx.lineWidth = 2;
  for (let i = -height; i < width; i += 14) {
    ctx.beginPath();
    ctx.moveTo(i, height);
    ctx.lineTo(i + height, 0);
    ctx.stroke();
  }
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.arc(width * 0.78, height * 0.3, height * 0.42, 0, Math.PI * 2);
  ctx.fill();
  drawSystemWindow(ctx, project, d, width / 2, height / 2, area, false);
  return height;
}

export function renderPage(
  ctx: CanvasRenderingContext2D,
  project: Project,
  page: Page,
  images: Map<string, HTMLImageElement | null>,
  opts: RenderOptions,
): RenderResult {
  const rects = panelRects(resolveLayout(page.layoutId, page.panels.length), opts.dir);
  return drawPanels(ctx, project, page, images, opts, {
    width: PAGE_W,
    height: PAGE_H,
    panels: rects,
    bubbleAreas: rects,
    gaps: rects.map(() => 0),
  });
}

/** Webtoon format: draws one page of the chapter as a section of the vertical strip (canvas: STRIP_W × stripGeometry().height). */
export function renderStrip(
  ctx: CanvasRenderingContext2D,
  project: Project,
  page: Page,
  images: Map<string, HTMLImageElement | null>,
  opts: Omit<RenderOptions, 'dir'>,
): RenderResult {
  // Webtoons are read top to bottom, left to right.
  return drawPanels(ctx, project, page, images, { ...opts, dir: 'ltr' }, stripGeometry(page.panels));
}


function drawPanels(
  ctx: CanvasRenderingContext2D,
  project: Project,
  page: Page,
  images: Map<string, HTMLImageElement | null>,
  opts: RenderOptions,
  geo: StripGeometry,
): RenderResult {
  const rects = geo.panels;
  const bubbles: BubbleHit[] = [];

  ctx.save();
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, geo.width, geo.height);

  // Insets are drawn last so they lie on top of the panel they belong to.
  const drawOrder = page.panels.map((_, i) => i).sort((a, b) => Number(rects[a]?.inset ?? false) - Number(rects[b]?.inset ?? false));
  drawOrder.forEach((i) => {
    const pn = page.panels[i];
    const r = rects[i];
    if (!r) return;
    const imgRef = pn.images.find((im) => im.id === pn.selectedImageId);
    // Without an image the editor shows the layout sketch; exports never do.
    const sketchRef = !imgRef && opts.editorMarks ? pn.sketch : undefined;
    const el = imgRef ? images.get(imgRef.id) : sketchRef ? images.get(sketchRef.id) : null;

    if (r.inset) {
      // White border that separates the inset from the panel below.
      polyPath(ctx, shrinkPolygon(r.poly, -7));
      ctx.fillStyle = '#fff';
      ctx.fill();
    }
    ctx.save();
    polyPath(ctx, r.poly);
    ctx.clip();
    if (pn.fill) {
      drawFill(ctx, pn.fill, r, project.story.palette === 'color');
    } else if (el) {
      const s = Math.max(r.w / el.width, r.h / el.height);
      const w = el.width * s;
      const h = el.height * s;
      if (project.story.palette !== 'color') ctx.filter = 'grayscale(1)';
      ctx.drawImage(el, r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h);
      ctx.filter = 'none';
    } else if (opts.editorMarks) {
      ctx.fillStyle = '#f1f1f1';
      ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.fillStyle = '#d4d4d4';
      ctx.font = `700 ${Math.min(r.w, r.h) * 0.4}px "Space Grotesk", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(i + 1), r.x + r.w / 2, r.y + r.h / 2);
      ctx.fillStyle = '#777';
      ctx.font = '18px "Space Grotesk", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      wrap(ctx, pn.description || t('lib.render.noDescription'), r.w - 24)
        .slice(0, Math.floor((r.h - 24) / 22))
        .forEach((l, k) => ctx.fillText(l, r.x + 12, r.y + 12 + k * 22));
    }

    // SFX
    if (pn.sfx.trim()) {
      let size = Math.max(36, Math.min(r.w, r.h) * 0.16);
      ctx.save();
      ctx.font = `${size}px Bangers, Impact, sans-serif`;
      // Long SFX in flat strips: shrink to fit the panel width.
      const tw = ctx.measureText(pn.sfx).width;
      if (tw > r.w * 0.8) {
        size = Math.max(22, (size * r.w * 0.8) / tw);
        ctx.font = `${size}px Bangers, Impact, sans-serif`;
      }
      const sx = Math.min(r.w * 0.5, Math.max(r.w * 0.3, Math.min(tw, r.w * 0.8) / 2 + 10));
      ctx.translate(opts.dir === 'rtl' ? r.x + sx : r.x + r.w - sx, r.y + r.h * 0.78);
      ctx.rotate(-0.17);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = size * 0.18;
      ctx.strokeStyle = '#fff';
      ctx.strokeText(pn.sfx, 0, 0);
      ctx.fillStyle = '#000';
      ctx.fillText(pn.sfx, 0, 0);
      ctx.restore();
    }
    ctx.restore();

    ctx.lineWidth = 4;
    ctx.strokeStyle = '#000';
    ctx.lineJoin = 'miter';
    polyPath(ctx, r.poly);
    ctx.stroke();

    if (opts.editorMarks && el && (sketchRef || pn.imageStale)) {
      // Orange corner: outdated image. Blue corner: only a sketch (grey when the sketch is outdated).
      ctx.fillStyle = sketchRef ? (pn.sketchStale ? '#94a3b8' : '#3b82f6') : '#f59e0b';
      ctx.beginPath();
      ctx.moveTo(r.x + r.w - 46, r.y);
      ctx.lineTo(r.x + r.w, r.y);
      ctx.lineTo(r.x + r.w, r.y + 46);
      ctx.closePath();
      ctx.fill();
    }
  });

  // Bubbles last, so they may extend past panel borders
  const markers: MarkerHit[] = [];
  const markerOf = (pn: Page['panels'][number], cid: string) => opts.overrideMarkers?.get(`${pn.id}:${cid}`) ?? pn.speakerPos?.[cid];
  page.panels.forEach((pn, i) => {
    const r = rects[i];
    if (!r) return;
    const area = geo.bubbleAreas[i] ?? r;
    const gap = geo.gaps[i] ?? 0;
    const perSpeaker = new Map<string, number>();
    let prev: (Ellipse & { d: Dialogue }) | null = null;
    pn.dialogue.forEach((d, k) => {
      const isSystem = d.kind === 'system';
      if (!d.text.trim() && !(isSystem && d.system?.status)) return;
      const mark = d.speakerId && POINTING.includes(d.kind) ? markerOf(pn, d.speakerId) : undefined;
      const manual = opts.overridePos?.get(d.id) ?? d.pos;
      const chained = !!d.chain && !isSystem && prev !== null && prev.d.kind === d.kind && prev.d.speakerId === d.speakerId;
      let pos = manual ?? defaultPos(k, opts.dir, d.kind, project.story.format === 'webtoon');
      if (!manual && chained) {
        // Below the previous bubble, shifted a little towards the middle of the panel.
        const { rx, ry } = measureBubble(ctx, d, area);
        const towards = prev!.cx < r.x + r.w / 2 ? 1 : -1;
        const cx = prev!.cx + towards * Math.min(prev!.rx, rx) * 0.45;
        const cy = prev!.cy + prev!.ry + ry + 18;
        pos = { x: (cx - r.x) / r.w, y: (cy - r.y) / r.h };
      } else if (!manual && mark) {
        // Next to the speaker: above them, or below when they are near the top; a second line of the same speaker stacks further away.
        const n = perSpeaker.get(d.speakerId!) ?? 0;
        const up = mark.y > 0.4;
        pos = { x: Math.min(Math.max(mark.x, 0.2), 0.8), y: up ? mark.y - 0.32 - n * 0.2 : mark.y + 0.32 + n * 0.2 };
      }
      if (d.speakerId && !chained) perSpeaker.set(d.speakerId, (perSpeaker.get(d.speakerId) ?? 0) + 1);
      // Webtoon: the first bubble sits in the white space above the panel.
      if (!manual && !mark && k === 0 && !isSystem && gap >= GAP_FOR_BUBBLES) pos = { x: 0.5, y: -(gap * 0.45) / r.h };
      const x = r.x + pos.x * r.w;
      const y = r.y + pos.y * r.h;
      // Tail rules: chained bubbles and the only person in the panel need none (unless a marker was placed);
      // a speaker outside the picture points at the nearest side edge instead of at someone in it.
      const inPanel = !!d.speakerId && pn.characterIds.includes(d.speakerId);
      const alone = inPanel && pn.characterIds.length === 1;
      const offPanel = !!d.speakerId && !inPanel;
      let target = mark ? { x: r.x + mark.x * r.w, y: r.y + mark.y * r.h } : null;
      if (!target && offPanel) target = { x: x < r.x + r.w / 2 ? r.x - 60 : r.x + r.w + 60, y };
      // Thoughts from outside the picture read like narration: no circles leading nowhere.
      const noTail = chained || (!mark && (alone || (offPanel && d.kind === 'thought')));
      const { cx, cy, rx, ry } = isSystem
        ? drawSystemWindow(ctx, project, d, x, y, area, !manual)
        : drawBubble(ctx, d, x, y, area, !manual, target, noTail);
      if (chained) {
        drawChainLink(ctx, d.kind, prev!, { cx, cy, rx, ry });
      }
      prev = isSystem ? null : { cx, cy, rx, ry, d };
      bubbles.push({ panelIndex: i, dialogueId: d.id, cx, cy, rx, ry, shape: isSystem ? 'rect' : 'ellipse' });
    });
    // Speaker markers: only in the editor and only on the selected panel. Dashed = not placed yet.
    if (opts.editorMarks && pn.id === opts.selectedPanelId) {
      const speakers = panelSpeakers(pn);
      speakers.forEach((cid, n) => {
        const stored = markerOf(pn, cid);
        const m = stored ?? ghostSpot(n, speakers.length);
        const mx = r.x + m.x * r.w;
        const my = r.y + m.y * r.h;
        const name = project.characters.find((c) => c.id === cid)?.name.replace(/^#\d+\s*/, '').replace(/[()]/g, '').trim() || '?';
        const colour = ['#22D3EE', '#F472B6', '#FACC15', '#4ADE80'][n % 4];
        ctx.save();
        ctx.globalAlpha = stored ? 1 : 0.75;
        ctx.setLineDash(stored ? [] : [5, 4]);
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#0B0B0F';
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.arc(mx, my, 17, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#0B0B0F';
        ctx.font = '700 18px "Space Grotesk", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(name[0].toUpperCase(), mx, my + 1);
        ctx.restore();
        markers.push({ panelIndex: i, characterId: cid, x: mx, y: my, r: 20 });
      });
    }
  });

  if (opts.editorMarks && opts.selectedPanelId) {
    const idx = page.panels.findIndex((p) => p.id === opts.selectedPanelId);
    const r = rects[idx];
    if (r) {
      // Byte Kitsune marker: cyan with a dark outline, visible on white and on ink
      const outline = shrinkPolygon(r.poly, -5);
      ctx.lineWidth = 10;
      ctx.strokeStyle = '#0B0B0F';
      polyPath(ctx, outline);
      ctx.stroke();
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#22D3EE';
      polyPath(ctx, outline);
      ctx.stroke();
    }
  }
  ctx.restore();
  return { panels: rects, bubbles, markers };
}

export async function renderPageBlob(project: Project, page: Page, dir: 'rtl' | 'ltr'): Promise<Blob> {
  await ensureFonts();
  const images = await loadPageImages(page);
  const canvas = document.createElement('canvas');
  canvas.width = PAGE_W;
  canvas.height = PAGE_H;
  const ctx = canvas.getContext('2d')!;
  renderPage(ctx, project, page, images, { dir, editorMarks: false });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(t('lib.render.exportFailed')))), 'image/png'),
  );
}

/** Webtoon: one section of the strip as a single PNG. */
export async function renderStripBlob(project: Project, page: Page): Promise<Blob> {
  await ensureFonts();
  const canvas = document.createElement('canvas');
  canvas.width = STRIP_W;
  canvas.height = stripGeometry(page.panels).height;
  renderStrip(canvas.getContext('2d')!, project, page, await loadPageImages(page), { editorMarks: false });
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(t('lib.render.exportFailed')))), 'image/png'),
  );
}

/**
 * Webtoon export: the whole chapter as one strip, cut into images of STRIP_W × SLICE_H
 * (the last one shorter), as webtoon platforms expect.
 */
export async function renderStripSlices(project: Project, chapter: Chapter): Promise<Blob[]> {
  await ensureFonts();
  const sections: HTMLCanvasElement[] = [];
  for (const page of chapter.pages) {
    const c = document.createElement('canvas');
    c.width = STRIP_W;
    c.height = stripGeometry(page.panels).height;
    renderStrip(c.getContext('2d')!, project, page, await loadPageImages(page), { editorMarks: false });
    sections.push(c);
  }
  const total = sections.reduce((n, c) => n + c.height, 0);
  const blobs: Blob[] = [];
  for (let top = 0; top < total; top += SLICE_H) {
    const slice = document.createElement('canvas');
    slice.width = STRIP_W;
    slice.height = Math.min(SLICE_H, total - top);
    const ctx = slice.getContext('2d')!;
    let y = -top;
    for (const c of sections) {
      if (y + c.height > 0 && y < slice.height) ctx.drawImage(c, 0, y);
      y += c.height;
    }
    blobs.push(
      await new Promise<Blob>((resolve, reject) =>
        slice.toBlob((b) => (b ? resolve(b) : reject(new Error(t('lib.render.exportFailed')))), 'image/png'),
      ),
    );
  }
  return blobs;
}

export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
