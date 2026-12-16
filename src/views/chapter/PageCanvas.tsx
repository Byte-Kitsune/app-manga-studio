import { useEffect, useRef, useState } from 'react';
import type { Page, Project } from '../../types';
import { PAGE_H, PAGE_W } from '../../lib/layouts';
import { ensureFonts, loadPageImages, renderPage, type RenderResult } from '../../lib/render';

interface Props {
  project: Project;
  page: Page;
  dir: 'rtl' | 'ltr';
  selectedPanelId?: string;
  onSelectPanel: (id: string | undefined) => void;
  onMoveBubble: (panelId: string, dialogueId: string, pos: { x: number; y: number }) => void;
}

export function PageCanvas({ project, page, dir, selectedPanelId, onSelectPanel, onMoveBubble }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [images, setImages] = useState<Map<string, HTMLImageElement | null>>(new Map());
  const [fontsReady, setFontsReady] = useState(false);
  const hits = useRef<RenderResult | null>(null);
  const override = useRef(new Map<string, { x: number; y: number }>());
  const drag = useRef<{ dialogueId: string; panelIndex: number; dx: number; dy: number } | null>(null);

  const imageKey = page.panels.map((p) => p.selectedImageId ?? '-').join(',');

  useEffect(() => {
    ensureFonts().then(() => setFontsReady(true));
  }, []);

  useEffect(() => {
    let alive = true;
    loadPageImages(page).then((m) => alive && setImages(m));
    return () => {
      alive = false;
    };
  }, [imageKey]);

  const draw = () => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    hits.current = renderPage(ctx, project, page, images, {
      dir,
      editorMarks: true,
      selectedPanelId,
      overridePos: override.current,
    });
  };

  useEffect(draw, [project, page, images, dir, selectedPanelId, fontsReady]);

  const toPage = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * PAGE_W, y: ((e.clientY - r.top) / r.height) * PAGE_H };
  };

  const onDown = (e: React.PointerEvent) => {
    const h = hits.current;
    if (!h) return;
    const { x, y } = toPage(e);
    for (let i = h.bubbles.length - 1; i >= 0; i--) {
      const b = h.bubbles[i];
      const inside =
        b.shape === 'rect' ? Math.abs(x - b.cx) <= b.rx && Math.abs(y - b.cy) <= b.ry : ((x - b.cx) / b.rx) ** 2 + ((y - b.cy) / b.ry) ** 2 <= 1.1;
      if (inside) {
        drag.current = { dialogueId: b.dialogueId, panelIndex: b.panelIndex, dx: x - b.cx, dy: y - b.cy };
        canvasRef.current!.setPointerCapture(e.pointerId);
        onSelectPanel(page.panels[b.panelIndex]?.id);
        return;
      }
    }
    const idx = h.panels.findIndex((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
    onSelectPanel(idx >= 0 ? page.panels[idx].id : undefined);
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const h = hits.current;
    if (!d || !h) return;
    const { x, y } = toPage(e);
    const r = h.panels[d.panelIndex];
    override.current.set(d.dialogueId, { x: (x - d.dx - r.x) / r.w, y: (y - d.dy - r.y) / r.h });
    draw();
  };

  const onUp = () => {
    const d = drag.current;
    if (!d) return;
    const pos = override.current.get(d.dialogueId);
    drag.current = null;
    if (pos) onMoveBubble(page.panels[d.panelIndex].id, d.dialogueId, { x: round(pos.x), y: round(pos.y) });
    override.current.delete(d.dialogueId);
  };

  return (
    <canvas
      ref={canvasRef}
      width={PAGE_W}
      height={PAGE_H}
      className="page-canvas"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    />
  );
}

const round = (n: number) => Math.round(n * 1000) / 1000;
