import { useEffect, useRef, useState } from 'react';
import type { ComicFormat, Page, Project } from '../../types';
import { PAGE_H, PAGE_W, panelAt } from '../../lib/layouts';
import { ensureFonts, loadPageImages, renderPage, renderStrip, type RenderResult } from '../../lib/render';
import { STRIP_W, stripGeometry } from '../../lib/strip';

interface Props {
  project: Project;
  page: Page;
  dir: 'rtl' | 'ltr';
  /** Webtoon: the page is drawn as a section of the vertical strip. */
  format: ComicFormat;
  selectedPanelId?: string;
  onSelectPanel: (id: string | undefined) => void;
  onMoveBubble: (panelId: string, dialogueId: string, pos: { x: number; y: number }) => void;
  /** A speaker marker was dragged: where the character is in the panel (0..1). */
  onMoveMarker: (panelId: string, characterId: string, pos: { x: number; y: number }) => void;
}

export function PageCanvas({ project, page, dir, format, selectedPanelId, onSelectPanel, onMoveBubble, onMoveMarker }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [images, setImages] = useState<Map<string, HTMLImageElement | null>>(new Map());
  const [fontsReady, setFontsReady] = useState(false);
  const hits = useRef<RenderResult | null>(null);
  const override = useRef(new Map<string, { x: number; y: number }>());
  const drag = useRef<{ dialogueId: string; panelIndex: number; dx: number; dy: number } | null>(null);
  const markerDrag = useRef<{ key: string; characterId: string; panelIndex: number } | null>(null);
  const overrideMarkers = useRef(new Map<string, { x: number; y: number }>());

  const imageKey = page.panels.map((p) => p.selectedImageId ?? p.sketch?.id ?? '-').join(',');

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

  const strip = format === 'webtoon';
  const width = strip ? STRIP_W : PAGE_W;
  const height = strip ? stripGeometry(page.panels).height : PAGE_H;

  const draw = () => {
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const opts = { editorMarks: true, selectedPanelId, overridePos: override.current, overrideMarkers: overrideMarkers.current };
    hits.current = strip ? renderStrip(ctx, project, page, images, opts) : renderPage(ctx, project, page, images, { ...opts, dir });
  };

  // The renderer reads only the story settings and the characters besides the page itself.
  useEffect(draw, [project.story, project.characters, page, images, dir, strip, height, selectedPanelId, fontsReady]);

  const toPage = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * width, y: ((e.clientY - r.top) / r.height) * height };
  };

  const onDown = (e: React.PointerEvent) => {
    const h = hits.current;
    if (!h) return;
    const { x, y } = toPage(e);
    // Speaker markers sit on top of everything on the selected panel, so they win over bubbles.
    for (const m of h.markers) {
      if (Math.hypot(x - m.x, y - m.y) <= m.r) {
        markerDrag.current = { key: `${page.panels[m.panelIndex].id}:${m.characterId}`, characterId: m.characterId, panelIndex: m.panelIndex };
        canvasRef.current!.setPointerCapture(e.pointerId);
        return;
      }
    }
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
    const idx = panelAt(h.panels, x, y);
    onSelectPanel(idx >= 0 ? page.panels[idx].id : undefined);
  };

  const onMove = (e: React.PointerEvent) => {
    const h = hits.current;
    const md = markerDrag.current;
    if (md && h) {
      const { x, y } = toPage(e);
      const r = h.panels[md.panelIndex];
      const clamp = (v: number) => Math.min(Math.max(v, 0), 1);
      overrideMarkers.current.set(md.key, { x: clamp((x - r.x) / r.w), y: clamp((y - r.y) / r.h) });
      draw();
      return;
    }
    const d = drag.current;
    if (!d || !h) return;
    const { x, y } = toPage(e);
    const r = h.panels[d.panelIndex];
    override.current.set(d.dialogueId, { x: (x - d.dx - r.x) / r.w, y: (y - d.dy - r.y) / r.h });
    draw();
  };

  const onUp = () => {
    const md = markerDrag.current;
    if (md) {
      const pos = overrideMarkers.current.get(md.key);
      markerDrag.current = null;
      if (pos) onMoveMarker(page.panels[md.panelIndex].id, md.characterId, { x: round(pos.x), y: round(pos.y) });
      overrideMarkers.current.delete(md.key);
      return;
    }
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
      width={width}
      height={height}
      className={strip ? 'page-canvas strip' : 'page-canvas'}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
    />
  );
}

const round = (n: number) => Math.round(n * 1000) / 1000;
