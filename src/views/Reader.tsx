import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Chapter, Page, Project } from '../types';
import { useStore } from '../store';
import { t } from '../i18n';
import { PAGE_H, PAGE_W } from '../lib/layouts';
import { ensureFonts, renderPage, renderStrip } from '../lib/render';
import { STRIP_W, stripGeometry } from '../lib/strip';
import { pageContext, usePageImages, useRedraw } from './pageDrawing';

const POSITION_KEY = 'manga-studio-reader';
/** Sections this close to the screen are drawn; farther ones are dropped again to save memory. */
const DRAW_MARGIN = '2500px 0px';

/** Finished = every panel has its picture (solid fills need none). */
function isFinished(ch: Chapter): boolean {
  const panels = ch.pages.flatMap((p) => p.panels);
  return panels.length > 0 && panels.every((pn) => pn.fill || pn.images.some((i) => i.id === pn.selectedImageId));
}

/** Titles like "Chapter 4: Fever" already carry their number. */
const hasNumber = (title: string, n: number) => new RegExp(`^\\S+ ${n}\\b`).test(title.trim());

interface SectionProps {
  project: Project;
  page: Page;
  dir: 'rtl' | 'ltr';
}

/** Changes elsewhere in the project (new images, costs, other chapters) must not redraw a section. */
const sameSection = (a: SectionProps, b: SectionProps) =>
  a.page === b.page && a.dir === b.dir && a.project.story === b.project.story && a.project.characters === b.project.characters;

/** One page or strip section, drawn exactly like the export. */
const Section = memo(function Section({ project, page, dir }: SectionProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [fontsReady, setFontsReady] = useState(false);
  const images = usePageImages(page, near);
  const strip = project.story.format === 'webtoon';
  const width = strip ? STRIP_W : PAGE_W;
  const height = strip ? stripGeometry(page.panels).height : PAGE_H;
  // Sharp lettering on high-density screens.
  const scale = Math.min(2, Math.max(1, window.devicePixelRatio || 1));

  useEffect(() => {
    // Fast scrolling reports several changes at once; only the last one is current.
    const io = new IntersectionObserver((entries) => setNear(entries[entries.length - 1].isIntersecting), { root: box.current!.closest('.reader'), rootMargin: DRAW_MARGIN });
    io.observe(box.current!);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    void ensureFonts().then(() => setFontsReady(true));
  }, []);

  const draw = useCallback(() => {
    const ctx = pageContext(canvas.current);
    if (!ctx || !fontsReady) return;
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (strip) renderStrip(ctx, project, page, images, { editorMarks: false });
    else renderPage(ctx, project, page, images, { editorMarks: false, dir });
  }, [images, fontsReady, project.story, project.characters, page, dir, strip, height, scale]);
  useEffect(draw, [draw, near]);
  useRedraw(canvas, draw, near);

  return (
    <div ref={box} className="reader-section" style={{ aspectRatio: `${width} / ${height}` }}>
      {near && <canvas ref={canvas} width={Math.round(width * scale)} height={Math.round(height * scale)} />}
    </div>
  );
}, sameSection);

/** Read-only view of all finished chapters as one endless scroll. Remembers where the reader stopped. */
export function Reader({ onClose }: { onClose: () => void }) {
  const { project, settings } = useStore();
  const root = useRef<HTMLDivElement>(null);
  const [current, setCurrent] = useState('');
  const [barHidden, setBarHidden] = useState(false);
  const chapters = useMemo(() => project.chapters.map((ch, i) => ({ ch, n: i + 1 })).filter(({ ch }) => isFinished(ch)), [project.chapters]);

  const chapterEl = (id: string) => root.current?.querySelector<HTMLElement>(`[data-chapter="${id}"]`);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(POSITION_KEY) ?? 'null') as { chapter: string; at: number } | null;
      const el = saved && chapterEl(saved.chapter);
      if (el) root.current!.scrollTop = el.offsetTop + saved.at * el.offsetHeight;
    } catch {
      /* start at the top */
    }
    root.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const lastTop = useRef(0);
  const onScroll = () => {
    const top = root.current!.scrollTop;
    if (Math.abs(top - lastTop.current) > 8) {
      setBarHidden(top > lastTop.current && top > 80);
      lastTop.current = top;
    }
    const here = [...chapters].reverse().map(({ ch }) => chapterEl(ch.id)).find((el) => el && el.offsetTop <= top + 100);
    if (!here) return;
    setCurrent(here.dataset.chapter!);
    localStorage.setItem(POSITION_KEY, JSON.stringify({ chapter: here.dataset.chapter, at: Math.max(0, (top - here.offsetTop) / here.offsetHeight) }));
  };

  return (
    <div className="reader" ref={root} tabIndex={-1} onScroll={onScroll}>
      <div className={`reader-bar ${barHidden ? 'hidden' : ''}`}>
        {chapters.length > 0 && (
          <select
            value={current || chapters[0].ch.id}
            onChange={(e) => {
              const el = chapterEl(e.target.value);
              if (el) root.current!.scrollTop = el.offsetTop;
            }}
          >
            {chapters.map(({ ch, n }) => (
              <option key={ch.id} value={ch.id}>
                {n}. {ch.title}
              </option>
            ))}
          </select>
        )}
        <span className="spacer" />
        <button className="ghost" onClick={onClose}>
          {t('common.reader.close')}
        </button>
      </div>
      {chapters.length === 0 ? (
        <div className="empty">{t('common.reader.empty')}</div>
      ) : (
        <div className="reader-strip">
          {chapters.map(({ ch, n }) => (
            <article key={ch.id} data-chapter={ch.id}>
              <header className="reader-title">
                {!hasNumber(ch.title, n) && <span>{t('common.reader.chapter', { n })}</span>}
                <h2>{ch.title}</h2>
              </header>
              {ch.pages.map((pg) => (
                <Section key={pg.id} project={project} page={pg} dir={settings.readingDirection} />
              ))}
            </article>
          ))}
          <div className="reader-end">{t('common.reader.end')}</div>
        </div>
      )}
    </div>
  );
}
