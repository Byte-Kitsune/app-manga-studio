import type { Dialogue, Page, Project } from '../types';
import { imageElement } from './api';
import { PAGE_H, PAGE_W, panelRects, resolveLayout, type PxRect } from './layouts';
import { t } from '../i18n';

export interface BubbleHit {
  panelIndex: number;
  dialogueId: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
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
    await Promise.all([document.fonts.load('700 24px "Comic Neue"'), document.fonts.load('48px "Bangers"')]);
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
      if (!d.text.trim()) return;
      const manual = opts.overridePos?.get(d.id) ?? d.pos;
      const pos = manual ?? defaultPos(k, opts.dir, d.kind);
      const { cx, cy, rx, ry } = drawBubble(ctx, d, r.x + pos.x * r.w, r.y + pos.y * r.h, r, !manual);
      bubbles.push({ panelIndex: i, dialogueId: d.id, cx, cy, rx, ry });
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
