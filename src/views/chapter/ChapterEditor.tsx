import { useState } from 'react';
import JSZip from 'jszip';
import { useStore } from '../../store';
import type { Chapter, Page } from '../../types';
import { newPanel, uid } from '../../types';
import { Empty, Field, TextArea, TextInput } from '../../ui';
import { estimateImageCost, estimateSketchCost } from '../../lib/cost';
import { llm, parseJson } from '../../lib/llm';
import { chapterPlanPrompt, chapterSummaryPrompt, diffChapter, pageRewritePrompt, snapshotChapter, STORY_SYSTEM } from '../../lib/prompts';
import { panelFromRaw, type RawPanel } from '../../lib/sanitize';
import { layoutIconPolys, layoutsFor, resolveLayout, type Layout } from '../../lib/layouts';
import { t } from '../../i18n';
import { layoutLabel } from '../../i18n/labels';
import { downloadBlob, renderPageBlob, renderStripBlob, renderStripSlices } from '../../lib/render';
import { aspectValue, stripOf } from '../../lib/strip';
import { needsImage } from '../../lib/projectOps';
import { findPanel } from '../../lib/imageJobs';
import { PageCanvas } from './PageCanvas';
import { PanelInspector, usePanelActions } from './PanelInspector';
import { RippleDrawer } from './Ripple';

export function ChapterEditor({ chapterId }: { chapterId: string | null }) {
  const { project } = useStore();
  const chIndex = project.chapters.findIndex((c) => c.id === chapterId);
  if (chIndex < 0) return <Empty>{t('chapter.noChapter')}</Empty>;
  return <ChapterWorkspace key={chapterId} chapter={project.chapters[chIndex]} chIndex={chIndex} />;
}

function LayoutIcon({ layout }: { layout: Layout }) {
  return (
    <svg viewBox="0 0 100 140" className="layout-icon">
      {layoutIconPolys(layout, 1.4, 2.5).map((poly, i) => (
        <polygon key={i} points={poly.map((p) => `${p.x},${p.y}`).join(' ')} className={layout.panels[i].inset ? 'inset' : undefined} />
      ))}
    </svg>
  );
}

/** Webtoon section icon: the panels stacked with their proportions. */
function StripIcon({ page }: { page: Page }) {
  const rows = page.panels.map((pn) => 1 / aspectValue(stripOf(pn).aspect));
  const total = rows.reduce((a, b) => a + b, 0) || 1;
  let y = 4;
  return (
    <svg viewBox="0 0 100 140" className="layout-icon">
      {rows.map((h, i) => {
        const hh = (h / total) * (132 - rows.length * 3);
        const r = <rect key={i} x={6} y={y} width={88} height={Math.max(2, hh)} className="strip-rect" />;
        y += hh + 3;
        return r;
      })}
    </svg>
  );
}

function ChapterWorkspace({ chapter, chIndex }: { chapter: Chapter; chIndex: number }) {
  const { project, update, run, settings, addCost, getProject, toast } = useStore();
  const [pageId, setPageId] = useState<string | null>(chapter.pages[0]?.id ?? null);
  const [panelId, setPanelId] = useState<string | undefined>();
  const [showRipple, setShowRipple] = useState(false);
  const [showHead, setShowHead] = useState(chapter.pages.length === 0);
  const [pageCount, setPageCount] = useState(8);
  const [wishes, setWishes] = useState('');
  const [pageInstruction, setPageInstruction] = useState('');
  const { patchPanel, generate, sketch } = usePanelActions(chapter.id);

  const pageIndex = Math.max(0, chapter.pages.findIndex((p) => p.id === pageId));
  const page: Page | undefined = chapter.pages[pageIndex];
  const panel = page?.panels.find((p) => p.id === panelId);
  const diffCount = chapter.baseline ? diffChapter(project, chapter).text.split('\n\n').filter(Boolean).length : 0;

  const setChapter = (fn: (ch: Chapter) => void) =>
    update((d) => {
      fn(d.chapters.find((c) => c.id === chapter.id)!);
    });

  // ------------------------------------------------ AI actions
  const draftChapter = () => {
    if (chapter.pages.length && !confirm(t('chapter.draft.confirmReplace'))) return;
    run(t('chapter.draft.job'), async (status) => {
      status(t('chapter.draft.writing'));
      const { text, cost, via } = await llm(STORY_SYSTEM, chapterPlanPrompt(project, chIndex, pageCount, wishes), {
        temperature: 0.85,
        maxTokens: 24000,
      });
      addCost('text', cost, t('chapter.draft.cost', { number: chIndex + 1 }), via);
      const r = parseJson<{ title?: string; pages: { notes?: string; panels: RawPanel[] }[] }>(text);
      const p = getProject();
      const pages: Page[] = (r.pages ?? []).map((pg) => {
        const panels = (pg.panels ?? []).map((raw) => panelFromRaw(p, raw));
        return { id: uid(), notes: pg.notes ?? '', panels, layoutId: layoutsFor(panels.length)[0].id };
      });
      if (!pages.length) throw new Error(t('chapter.draft.noPages'));
      setChapter((ch) => {
        // Replace placeholder titles ("Kapitel N" matches projects created before the English UI)
        if (r.title && (!ch.title || /^(Chapter|Kapitel) \d+$/.test(ch.title))) ch.title = r.title;
        ch.pages = pages;
        ch.baseline = snapshotChapter(ch);
      });
      setPageId(pages[0].id);
      setPanelId(undefined);
      setShowHead(false);
      toast(t('chapter.draft.done', { count: pages.length }));
    });
  };

  const rewritePage = () => {
    if (!page) return;
    if (page.panels.some((p) => p.images.length) && !confirm(t('chapter.page.confirmRewrite'))) return;
    run(t('chapter.page.rewriteJob', { number: pageIndex + 1 }), async () => {
      const { text, cost, via } = await llm(STORY_SYSTEM, pageRewritePrompt(project, chIndex, pageIndex, pageInstruction), { temperature: 0.85 });
      addCost('text', cost, t('chapter.page.rewriteCost'), via);
      const r = parseJson<{ notes?: string; panels: RawPanel[] }>(text);
      const p = getProject();
      const panels = (r.panels ?? []).map((raw) => panelFromRaw(p, raw));
      if (!panels.length) throw new Error(t('chapter.page.noPanels'));
      setChapter((ch) => {
        const pg = ch.pages.find((x) => x.id === page.id)!;
        pg.panels = panels;
        pg.notes = r.notes ?? pg.notes;
        pg.layoutId = layoutsFor(panels.length)[0].id;
      });
      setPanelId(undefined);
      setPageInstruction('');
      toast(t('chapter.page.rewritten'));
    });
  };

  const summarize = () =>
    run(t('chapter.summarizeJob.job'), async () => {
      const { text, cost, via } = await llm(STORY_SYSTEM, chapterSummaryPrompt(project, chapter), { temperature: 0.3 });
      addCost('text', cost, t('chapter.summarizeJob.cost'), via);
      const summary = parseJson<{ summary: string }>(text).summary;
      setChapter((ch) => {
        ch.summary = summary;
      });
      toast(t('chapter.summarizeJob.done'));
    });

  const generateMissing = async (scope: 'page' | 'chapter') => {
    const targets = (scope === 'page' && page ? [page] : chapter.pages).flatMap((pg) =>
      pg.panels.filter((pn) => needsImage(pn) && (!pn.selectedImageId || pn.imageStale) && pn.description.trim()).map((pn) => pn.id),
    );
    if (!targets.length) return toast(t('chapter.missing.allDone'));
    if (!confirm(t('chapter.missing.confirm', { count: targets.length, cost: `$${estimateImageCost(settings, targets.length).toFixed(2)}` }))) return;
    // One at a time, so the continuity reference sees the previous panel that was just generated
    for (const id of targets) {
      const ok = await generate(id, 1);
      if (!ok) break;
    }
  };

  /** Layout sketches for panels that still need an image and have no up-to-date sketch. */
  const sketchMissing = async (scope: 'page' | 'chapter') => {
    const targets = (scope === 'page' && page ? [page] : chapter.pages).flatMap((pg) =>
      pg.panels
        .filter((pn) => needsImage(pn) && pn.description.trim() && (!pn.sketch || pn.sketchStale) && (!pn.selectedImageId || pn.imageStale))
        .map((pn) => pn.id),
    );
    if (!targets.length) return toast(t('chapter.sketches.allDone'));
    if (!confirm(t('chapter.sketches.confirm', { count: targets.length, cost: `$${estimateSketchCost(settings, targets.length).toFixed(2)}` }))) return;
    // Sketches need no continuity, so a few run side by side.
    for (let i = 0; i < targets.length; i += 4) {
      const results = await Promise.all(targets.slice(i, i + 4).map((id) => sketch(id)));
      if (results.some((ok) => !ok)) break;
    }
  };

  // ------------------------------------------------ Pages/panels
  const addPage = () => {
    const pg: Page = { id: uid(), notes: '', layoutId: '3-rows', panels: [newPanel(), newPanel(), newPanel()] };
    setChapter((ch) => {
      ch.pages.splice(page ? pageIndex + 1 : ch.pages.length, 0, pg);
    });
    setPageId(pg.id);
    setPanelId(undefined);
  };

  const movePage = (dir: -1 | 1) =>
    setChapter((ch) => {
      const j = pageIndex + dir;
      if (j < 0 || j >= ch.pages.length) return;
      [ch.pages[pageIndex], ch.pages[j]] = [ch.pages[j], ch.pages[pageIndex]];
    });

  const deletePage = () => {
    if (!page || !confirm(t('chapter.pages.confirmDelete', { number: pageIndex + 1 }))) return;
    setChapter((ch) => {
      ch.pages.splice(pageIndex, 1);
    });
    setPageId(chapter.pages[pageIndex + 1]?.id ?? chapter.pages[pageIndex - 1]?.id ?? null);
  };

  const addPanel = () => {
    if (!page) return;
    const pn = newPanel();
    setChapter((ch) => {
      ch.pages.find((x) => x.id === page.id)!.panels.push(pn);
    });
    setPanelId(pn.id);
  };

  const movePanel = (dir: -1 | 1) =>
    panel &&
    update((d) => {
      const f = findPanel(d, chapter.id, panel.id);
      if (!f) return;
      const j = f.panelIndex + dir;
      if (j < 0 || j >= f.page.panels.length) return;
      [f.page.panels[f.panelIndex], f.page.panels[j]] = [f.page.panels[j], f.page.panels[f.panelIndex]];
    });

  const deletePanel = () =>
    panel &&
    update((d) => {
      const f = findPanel(d, chapter.id, panel.id);
      if (f) f.page.panels.splice(f.panelIndex, 1);
    });

  const webtoon = project.story.format === 'webtoon';

  const exportPage = () =>
    page &&
    run(t('chapter.export.pageJob'), async () => {
      const blob = webtoon ? await renderStripBlob(project, page) : await renderPageBlob(project, page, settings.readingDirection);
      downloadBlob(blob, t('chapter.export.pageFile', { chapter: String(chIndex + 1).padStart(2, '0'), page: String(pageIndex + 1).padStart(2, '0') }));
    });

  const exportChapter = () =>
    run(t('chapter.export.chapterJob'), async (status) => {
      const zip = new JSZip();
      if (webtoon) {
        // One continuous strip, cut into slices for webtoon platforms.
        const slices = await renderStripSlices(project, chapter);
        slices.forEach((b, i) => zip.file(t('chapter.export.sliceEntry', { n: String(i + 1).padStart(3, '0') }), b));
      }
      for (let i = 0; !webtoon && i < chapter.pages.length; i++) {
        status(t('chapter.export.progress', { current: i + 1, total: chapter.pages.length }));
        zip.file(t('chapter.export.zipEntry', { page: String(i + 1).padStart(2, '0') }), await renderPageBlob(project, chapter.pages[i], settings.readingDirection));
      }
      const safe = chapter.title.replace(/[^\p{L}\p{N} _-]/gu, '').trim();
      downloadBlob(await zip.generateAsync({ type: 'blob' }), t('chapter.export.chapterFile', { chapter: String(chIndex + 1).padStart(2, '0'), title: safe }));
    });

  const layouts = page ? layoutsFor(page.panels.length) : [];
  const activeLayout = page ? resolveLayout(page.layoutId, page.panels.length) : null;
  const panelIndex = panel && page ? page.panels.indexOf(panel) : -1;

  return (
    <div className="chapter">
      <div className="chapter-head">
        <div className="toolbar">
          <span className="ch-num">{t('chapter.toolbar.chapterNumber', { number: chIndex + 1 })}</span>
          <input className="title-input" value={chapter.title} onChange={(e) => setChapter((ch) => void (ch.title = e.target.value))} />
          <button className="ghost" onClick={() => setShowHead(!showHead)}>
            {showHead ? t('chapter.toolbar.hideHead') : t('chapter.toolbar.showHead')}
          </button>
          <span className="spacer" />
          <button onClick={() => setShowRipple(true)} className={diffCount ? 'attention' : ''}>
            {diffCount ? t('chapter.toolbar.checkImpactCount', { count: diffCount }) : t('chapter.toolbar.checkImpact')}
          </button>
          <button className="ghost" onClick={summarize}>
            {t('chapter.toolbar.summarize')}
          </button>
          <button className="ghost" onClick={() => sketchMissing('chapter')}>
            {t('chapter.toolbar.sketchChapter')}
          </button>
          <button className="ghost" onClick={() => generateMissing('chapter')}>
            {t('chapter.toolbar.missingImages')}
          </button>
          <button className="ghost" onClick={exportChapter}>
            {t('chapter.toolbar.exportChapter')}
          </button>
        </div>
        {showHead && (
          <div className="head-box">
            <Field label={t('chapter.draft.goal')} hint={t('chapter.draft.goalHint')}>
              <TextArea value={chapter.goal} onChange={(v) => setChapter((ch) => void (ch.goal = v))} rows={3} />
            </Field>
            <div className="row">
              {project.arcs.length > 0 && (
                <Field label={t('story.chapters.arc')}>
                  <select value={chapter.arcId ?? ''} onChange={(e) => setChapter((ch) => void (ch.arcId = e.target.value || null))}>
                    <option value="">{t('story.arcs.noArc')}</option>
                    {project.arcs.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.title}
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <Field label={t('story.chapters.timeframe')}>
                <TextInput value={chapter.timeframe} onChange={(v) => setChapter((ch) => void (ch.timeframe = v))} placeholder={t('story.chapters.timeframePlaceholder')} />
              </Field>
            </div>
            <div className="row">
              <Field label={t('chapter.draft.wishes')}>
                <TextInput value={wishes} onChange={setWishes} placeholder={t('chapter.draft.wishesPlaceholder')} />
              </Field>
              <Field label={t('chapter.draft.pageCount')}>
                <input type="number" min={1} max={30} value={pageCount} onChange={(e) => setPageCount(Number(e.target.value))} />
              </Field>
            </div>
            <button className="primary" onClick={draftChapter}>
              {t('chapter.draft.submit')}
            </button>
            {chapter.summary && <p className="summary">{t('chapter.draft.summary', { summary: chapter.summary })}</p>}
          </div>
        )}
      </div>

      <div className="chapter-body">
        <aside className="pages-pane">
          <div className="pane-head">
            <h3>{t(webtoon ? 'chapter.pages.sectionsTitle' : 'chapter.pages.title')}</h3>
            <button className="tiny" onClick={addPage}>
              +
            </button>
          </div>
          {chapter.pages.map((pg, i) => {
            const done = pg.panels.filter((p) => !needsImage(p) || (p.selectedImageId && !p.imageStale)).length;
            return (
              <div
                key={pg.id}
                className={`page-item ${pg.id === page?.id ? 'active' : ''}`}
                onClick={() => {
                  setPageId(pg.id);
                  setPanelId(undefined);
                }}
              >
                {webtoon ? <StripIcon page={pg} /> : <LayoutIcon layout={resolveLayout(pg.layoutId, pg.panels.length)} />}
                <div>
                  <div className="li-title">{t(webtoon ? 'chapter.pages.section' : 'chapter.pages.item', { number: i + 1 })}</div>
                  <div className="li-sub">
                    {t('chapter.pages.images', { done, total: pg.panels.length })}
                  </div>
                  {pg.notes && <div className="li-sub clamp">{pg.notes}</div>}
                </div>
              </div>
            );
          })}
          {page && (
            <div className="toolbar tight">
              <button className="ghost tiny" onClick={() => movePage(-1)}>
                ↑
              </button>
              <button className="ghost tiny" onClick={() => movePage(1)}>
                ↓
              </button>
              <button className="ghost tiny danger" onClick={deletePage}>
                {t('chapter.delete')}
              </button>
            </div>
          )}
        </aside>

        <main className="canvas-pane">
          {page ? (
            <PageCanvas
              project={project}
              page={page}
              dir={settings.readingDirection}
              format={project.story.format}
              selectedPanelId={panelId}
              onSelectPanel={setPanelId}
              onMoveBubble={(pid, did, pos) =>
                update((d) => {
                  const f = findPanel(d, chapter.id, pid);
                  const dl = f?.panel.dialogue.find((x) => x.id === did);
                  if (dl) dl.pos = pos;
                })
              }
              onMoveMarker={(pid, cid, pos) =>
                update((d) => {
                  const f = findPanel(d, chapter.id, pid);
                  if (!f) return;
                  // Auto-placed bubbles follow the marker; tails of all bubbles of this speaker point at it.
                  f.panel.speakerPos = { ...f.panel.speakerPos, [cid]: pos };
                })
              }
            />
          ) : (
            <Empty>{t('chapter.noPages')}</Empty>
          )}
        </main>

        <aside className="inspector-pane">
          {showRipple ? (
            <RippleDrawer chapter={chapter} chIndex={chIndex} onClose={() => setShowRipple(false)} />
          ) : panel ? (
            <>
              <button className="ghost tiny back" onClick={() => setPanelId(undefined)}>
                {t(webtoon ? 'chapter.pages.backSection' : 'chapter.pages.back', { number: pageIndex + 1 })}
              </button>
              <PanelInspector
                key={panel.id}
                chapterId={chapter.id}
                panel={panel}
                panelNumber={`${pageIndex + 1}.${panelIndex + 1}`}
                onMove={movePanel}
                onDelete={deletePanel}
              />
            </>
          ) : page ? (
            <div className="inspector">
              <h3>{t(webtoon ? 'chapter.pages.section' : 'chapter.page.title', { number: pageIndex + 1 })}</h3>
              <p className="hint">{t('chapter.page.selectHint')}</p>
              <Field label={t('chapter.page.purpose')}>
                <TextArea value={page.notes} rows={2} onChange={(v) => setChapter((ch) => void (ch.pages[pageIndex].notes = v))} />
              </Field>
              {webtoon ? (
                <p className="hint">{t('chapter.page.stripHint')}</p>
              ) : (
              <Field label={t('chapter.page.layout', { count: page.panels.length })}>
                <div className="layouts">
                  {layouts.map((l) => (
                    <button
                      key={l.id}
                      className={`layout-btn ${activeLayout?.id === l.id ? 'on' : ''}`}
                      title={layoutLabel(l.id)}
                      onClick={() => setChapter((ch) => void (ch.pages[pageIndex].layoutId = l.id))}
                    >
                      <LayoutIcon layout={l} />
                    </button>
                  ))}
                </div>
              </Field>
              )}
              <div className="toolbar">
                <button onClick={addPanel}>{t('chapter.page.addPanel')}</button>
                <button onClick={() => sketchMissing('page')}>{t('chapter.page.sketchMissing')}</button>
                <button onClick={() => generateMissing('page')}>{t('chapter.page.generateMissing')}</button>
                <button className="ghost" onClick={exportPage}>
                  {t('chapter.page.exportPng')}
                </button>
              </div>
              <div className="ai-box">
                <Field label={t('chapter.page.rewrite')} hint={t('chapter.page.rewriteHint')}>
                  <TextArea
                    value={pageInstruction}
                    onChange={setPageInstruction}
                    rows={3}
                    placeholder={t('chapter.page.rewritePlaceholder')}
                  />
                </Field>
                <button onClick={rewritePage}>{t('chapter.page.rewriteButton')}</button>
              </div>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
