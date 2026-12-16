import type { Dialogue, Page, Project } from '../types';
import { imageElement } from './api';
import { PAGE_H, PAGE_W, panelRects, resolveLayout, type PxRect } from './layouts';
import { t } from '../i18n';
import { findSnapshot, statusGroups } from './projectOps';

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

export interface RenderResult {
  panels: PxRect[];
  bubbles: BubbleHit[];
}

export interface RenderOptions {
  dir: 'rtl' | 'ltr';
  editorMarks: boolean;
  selectedPanelId?: string;
  overridePos?: Map<string, { x: number; y: number }>;
}

export async function loadPageImages(page: Page): Promise<Map<string, HTMLImageElement | null>> {
  const map = new Map<string, HTMLImageElement | null>();
  await Promise.all(
    page.panels.map(async (pn) => {
      const img = pn.images.find((i) => i.id === pn.selectedImageId);
      if (img) map.set(img.id, await imageElement(img));
    }),
  );
  return map;
}

export async function ensureFonts(): Promise<void> {
  try {
    await Promise.all([
      document.fonts.load('700 24px "Comic Neue"'),
      document.fonts.load('48px "Bangers"'),
      document.fonts.load('600 20px "JetBrains Mono"'),
      document.fonts.load('400 20px "JetBrains Mono"'),
    ]);
  } catch {
    /* fall back to the default font */
  }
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

function defaultPos(i: number, dir: 'rtl' | 'ltr', kind: Dialogue['kind']): { x: number; y: number } {
  // Lower middle: the upper area is where speech bubbles start.
  if (kind === 'system') return { x: 0.5, y: 0.62 };
  if (kind === 'narration') return { x: dir === 'rtl' ? 0.8 : 0.2, y: 0.1 + i * 0.05 };
  const col = i % 3;
  const row = Math.floor(i / 3);
  return {
    x: dir === 'rtl' ? 0.76 - col * 0.27 : 0.24 + col * 0.27,
    y: 0.16 + row * 0.3 + col * 0.07,
  };
}

function drawBubble(
  ctx: CanvasRenderingContext2D,
  d: Dialogue,
  cx: number,
  cy: number,
  rect: PxRect,
  clamp: boolean,
): { cx: number; cy: number; rx: number; ry: number } {
  const shout = d.kind === 'shout';
  const fontSize = shout ? 27 : 23;
  ctx.font = `700 ${fontSize}px "Comic Neue", "Comic Sans MS", sans-serif`;
  const maxW = Math.max(120, Math.min(rect.w * 0.42, 270));
  const text = shout ? d.text.toUpperCase() : d.text;
  const lines = wrap(ctx, text, maxW);
  const lh = fontSize * 1.18;
  const tw = Math.max(...lines.map((l) => ctx.measureText(l).width));
  const th = lines.length * lh;

  let rx = d.kind === 'narration' ? tw / 2 + 16 : (tw / 2 + 14) * 1.2;
  let ry = d.kind === 'narration' ? th / 2 + 12 : (th / 2 + 12) * 1.3;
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

  if (d.kind === 'narration') {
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
    if (d.kind === 'speech' || d.kind === 'shout') {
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
    if (d.kind === 'thought') {
      ctx.lineWidth = 3;
      for (const [ox, oy, r] of [
        [0.3, 1.25, 9],
        [0.45, 1.55, 6],
      ] as const) {
        ctx.beginPath();
        ctx.arc(cx + rx * ox, cy + ry * oy, r, 0, Math.PI * 2);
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

// ---------------------------------------------------------------- system windows

const SYS_FONT = '"JetBrains Mono", "DejaVu Sans Mono", monospace';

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
      if (g.group.trim()) lines.push({ type: 'group', text: g.group.trim().toUpperCase() });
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

/**
 * Game-UI window: black title bar, white body with a double frame and corner marks.
 * Hidden status fields (only in the "full" view) are marked with ◆.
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
  const fs = 19;
  const lh = fs * 1.42;
  const pad = 18;
  const maxW = Math.max(220, Math.min(rect.w * 0.8, 460)) - pad * 2;
  const font = (weight: number, size = fs) => `${weight} ${size}px ${SYS_FONT}`;
  const title = (d.system?.title || 'STATUS').toUpperCase();

  // Lay out the body into rows of [left, right] text.
  type Row = { left: string; right?: string; kind: 'group' | 'pair' | 'text'; hidden?: boolean };
  const rows: Row[] = [];
  ctx.font = font(400);
  for (const l of systemLines(project, d)) {
    if (l.type === 'group') rows.push({ left: l.text, kind: 'group' });
    else if (l.type === 'pair') rows.push({ left: `${l.hidden ? '◆ ' : ''}${l.label}`, right: l.value, kind: 'pair', hidden: l.hidden });
    else if (l.type === 'text') wrap(ctx, l.text, maxW).forEach((w) => rows.push({ left: w, kind: 'text' }));
    else {
      // Inline attributes: as many "STR 4" cells per row as fit, in aligned columns (monospace font).
      const cells = l.items.map((it) => `${it.hidden ? '◆' : ''}${it.label} ${it.value}`);
      const col = Math.max(...cells.map((c) => c.length)) + 2;
      const maxPerRow = Math.max(1, Math.floor((maxW / ctx.measureText('0').width + 2) / col));
      // Balance the rows (7 attributes → 4 + 3 instead of 5 + 2).
      const perRow = Math.ceil(cells.length / Math.ceil(cells.length / maxPerRow));
      for (let i = 0; i < cells.length; i += perRow) {
        const slice = cells.slice(i, i + perRow);
        rows.push({ left: slice.map((c, k) => (k < slice.length - 1 ? c.padEnd(col) : c)).join(''), kind: 'text' });
      }
    }
  }

  const rowW = (r: Row) => {
    ctx.font = font(r.kind === 'group' ? 600 : 400, r.kind === 'group' ? fs * 0.78 : fs);
    return ctx.measureText(r.left).width + (r.right ? ctx.measureText(r.right).width + fs * 1.5 : 0);
  };
  ctx.font = font(600, fs * 0.92);
  const titleW = ctx.measureText(title).width + fs * 2;
  const innerW = Math.min(maxW, Math.max(titleW, ...rows.map(rowW), 160));
  const w = innerW + pad * 2;
  const headH = fs * 1.75;
  const bodyH = rows.reduce((n, r) => n + (r.kind === 'group' ? lh * 0.95 : lh), 0);
  const h = headH + (rows.length ? bodyH + pad * 1.2 : pad * 0.4);

  let rx = w / 2;
  let ry = h / 2;
  if (clamp) {
    cx = Math.min(Math.max(cx, rect.x + rx + 10), rect.x + rect.w - rx - 10);
    cy = Math.min(Math.max(cy, rect.y + ry + 10), rect.y + rect.h - ry - 10);
  }
  const x = cx - rx;
  const y = cy - ry;

  // Frame
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  ctx.fillRect(x, y, w, h);
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#000';
  ctx.strokeRect(x, y, w, h);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x + 6, y + headH + 5, w - 12, h - headH - 11);
  // Title bar
  ctx.fillStyle = '#000';
  ctx.fillRect(x, y, w, headH);
  ctx.fillStyle = '#fff';
  ctx.font = font(600, fs * 0.92);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, x + pad, y + headH / 2 + 1);
  // Corner marks
  ctx.fillStyle = '#000';
  const m = 9;
  for (const [px, py] of [
    [x - m / 2, y + h - m / 2],
    [x + w - m / 2, y + h - m / 2],
  ])
    ctx.fillRect(px, py, m, m);
  ctx.fillStyle = '#fff';
  ctx.fillRect(x + w - pad - 8, y + headH / 2 - 4, 8, 8);

  // Body
  let ty = y + headH + pad * 0.6;
  for (const r of rows) {
    const rh = r.kind === 'group' ? lh * 0.95 : lh;
    const mid = ty + rh / 2;
    ctx.textBaseline = 'middle';
    if (r.kind === 'group') {
      ctx.font = font(600, fs * 0.78);
      ctx.fillStyle = '#000';
      ctx.textAlign = 'left';
      ctx.fillText(r.left, x + pad, mid + 2);
      const tw = ctx.measureText(r.left).width;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x + pad + tw + 8, mid + 2);
      ctx.lineTo(x + w - pad, mid + 2);
      ctx.stroke();
    } else {
      ctx.font = font(400);
      ctx.fillStyle = '#000';
      ctx.textAlign = 'left';
      ctx.fillText(r.left, x + pad, mid);
      if (r.right) {
        ctx.font = font(600);
        ctx.textAlign = 'right';
        ctx.fillText(r.right, x + w - pad, mid);
      }
    }
    ty += rh;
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
  ctx.fillStyle = '#e9e9e9';
  ctx.fillRect(0, 0, width, height);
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
  const layout = resolveLayout(page.layoutId, page.panels.length);
  const rects = panelRects(layout, opts.dir);
  const bubbles: BubbleHit[] = [];

  ctx.save();
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, PAGE_W, PAGE_H);

  page.panels.forEach((pn, i) => {
    const r = rects[i];
    if (!r) return;
    const imgRef = pn.images.find((im) => im.id === pn.selectedImageId);
    const el = imgRef ? images.get(imgRef.id) : null;

    ctx.save();
    ctx.beginPath();
    ctx.rect(r.x, r.y, r.w, r.h);
    ctx.clip();
    if (el) {
      const s = Math.max(r.w / el.width, r.h / el.height);
      const w = el.width * s;
      const h = el.height * s;
      ctx.filter = 'grayscale(1)';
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
      const size = Math.max(36, Math.min(r.w, r.h) * 0.16);
      ctx.save();
      ctx.translate(opts.dir === 'rtl' ? r.x + r.w * 0.3 : r.x + r.w * 0.7, r.y + r.h * 0.78);
      ctx.rotate(-0.17);
      ctx.font = `${size}px Bangers, Impact, sans-serif`;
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
    ctx.strokeRect(r.x, r.y, r.w, r.h);

    if (opts.editorMarks && pn.imageStale && el) {
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.moveTo(r.x + r.w - 46, r.y);
      ctx.lineTo(r.x + r.w, r.y);
      ctx.lineTo(r.x + r.w, r.y + 46);
      ctx.closePath();
      ctx.fill();
    }
  });

  // Bubbles last, so they may extend past panel borders
  page.panels.forEach((pn, i) => {
    const r = rects[i];
    if (!r) return;
    pn.dialogue.forEach((d, k) => {
      const isSystem = d.kind === 'system';
      if (!d.text.trim() && !(isSystem && d.system?.status)) return;
      const manual = opts.overridePos?.get(d.id) ?? d.pos;
      const pos = manual ?? defaultPos(k, opts.dir, d.kind);
      const x = r.x + pos.x * r.w;
      const y = r.y + pos.y * r.h;
      const { cx, cy, rx, ry } = isSystem ? drawSystemWindow(ctx, project, d, x, y, r, !manual) : drawBubble(ctx, d, x, y, r, !manual);
      bubbles.push({ panelIndex: i, dialogueId: d.id, cx, cy, rx, ry, shape: isSystem ? 'rect' : 'ellipse' });
    });
  });

  if (opts.editorMarks && opts.selectedPanelId) {
    const idx = page.panels.findIndex((p) => p.id === opts.selectedPanelId);
    const r = rects[idx];
    if (r) {
      // Byte Kitsune marker: cyan with a dark outline, visible on white and on ink
      ctx.lineWidth = 10;
      ctx.strokeStyle = '#0B0B0F';
      ctx.strokeRect(r.x - 5, r.y - 5, r.w + 10, r.h + 10);
      ctx.lineWidth = 5;
      ctx.strokeStyle = '#22D3EE';
      ctx.strokeRect(r.x - 5, r.y - 5, r.w + 10, r.h + 10);
    }
  }
  ctx.restore();
  return { panels: rects, bubbles };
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

export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
