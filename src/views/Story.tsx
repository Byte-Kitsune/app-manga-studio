import { useState } from 'react';
import { useStore } from '../store';
import type { Arc, Chapter, ComicFormat, ComicPalette, ImageRef, StoryBible } from '../types';
import { newArc, newChapter } from '../types';
import { Empty, Field, TextArea, TextInput, Thumb } from '../ui';
import { allImages, removeArc } from '../lib/projectOps';
import { ImageGallery } from './shared';
import { llm, parseJson } from '../lib/llm';
import { nextChapterIdeasPrompt, STORY_SYSTEM } from '../lib/prompts';
import { t } from '../i18n';

interface Idea {
  title: string;
  goal: string;
  why: string;
}

const STORY_LANGUAGES = ['English', 'German', 'Japanese', 'French', 'Spanish'];

export function StoryView({ openChapter }: { openChapter: (id: string) => void }) {
  const { project, update, run, settings, addCost } = useStore();
  const s = project.story;
  const [ideas, setIdeas] = useState<Idea[]>([]);

  const set = (patch: Partial<StoryBible>) =>
    update((d) => {
      Object.assign(d.story, patch);
    });

  const addChapter = (title = '', goal = '', arcId: string | null = project.arcs[project.arcs.length - 1]?.id ?? null) => {
    const ch = newChapter({ title: title || t('story.chapters.defaultTitle', { n: project.chapters.length + 1 }), goal, arcId });
    update((d) => {
      d.chapters.push(ch);
    });
    return ch.id;
  };

  const suggest = () =>
    run(t('story.ideas.job'), async () => {
      const { text, cost, via } = await llm(STORY_SYSTEM, nextChapterIdeasPrompt(project), { temperature: 1 });
      addCost('text', cost, t('story.ideas.cost'), via);
      setIdeas(parseJson<{ options: Idea[] }>(text).options ?? []);
    });

  const move = (i: number, dir: -1 | 1) =>
    update((d) => {
      const j = i + dir;
      if (j < 0 || j >= d.chapters.length) return;
      [d.chapters[i], d.chapters[j]] = [d.chapters[j], d.chapters[i]];
    });

  return (
    <div className="page-scroll">
      <div className="two-col wide">
        <div>
          <h2>{t('story.bible.title')}</h2>
          <Field label={t('story.bible.storyTitle')}>
            <TextInput value={s.title} onChange={(v) => set({ title: v })} />
          </Field>
          <div className="row">
            <Field label={t('story.bible.genre')}>
              <TextInput value={s.genre} onChange={(v) => set({ genre: v })} placeholder={t('story.bible.genrePlaceholder')} />
            </Field>
            <Field label={t('story.bible.tone')}>
              <TextInput value={s.tone} onChange={(v) => set({ tone: v })} placeholder={t('story.bible.tonePlaceholder')} />
            </Field>
          </div>
          <Field label={t('story.bible.format')} hint={t('story.bible.formatHint')}>
            <select value={s.format} onChange={(e) => set({ format: e.target.value as ComicFormat })}>
              <option value="webtoon">{t('story.bible.formats.webtoon')}</option>
              <option value="pages">{t('story.bible.formats.pages')}</option>
            </select>
          </Field>
          <Field label={t('story.bible.palette')} hint={t('story.bible.paletteHint')}>
            <select value={s.palette} onChange={(e) => set({ palette: e.target.value as ComicPalette })}>
              <option value="bw">{t('story.bible.palettes.bw')}</option>
              <option value="color">{t('story.bible.palettes.color')}</option>
            </select>
          </Field>
          <Field label={t('story.bible.language')} hint={t('story.bible.languageHint')}>
            <input
              type="text"
              value={s.language}
              onChange={(e) => set({ language: e.target.value })}
              placeholder="English"
              list="story-languages"
            />
            <datalist id="story-languages">
              {STORY_LANGUAGES.map((l) => (
                <option key={l} value={l} />
              ))}
            </datalist>
          </Field>
          <Field label={t('story.bible.premise')} hint={t('story.bible.premiseHint')}>
            <TextArea value={s.premise} onChange={(v) => set({ premise: v })} rows={6} placeholder={t('story.bible.premisePlaceholder')} />
          </Field>
          <Field label={t('story.bible.arc')} hint={t('story.bible.arcHint')}>
            <TextArea value={s.arcNotes} onChange={(v) => set({ arcNotes: v })} rows={6} />
          </Field>
          <Field label={t('story.bible.artStyle')} hint={t('story.bible.artStyleHint')}>
            <TextArea value={s.artStyle} onChange={(v) => set({ artStyle: v })} rows={4} />
          </Field>
          <Field label={t('story.bible.localArtStyle')} hint={t('story.bible.localArtStyleHint')}>
            <TextArea value={s.localArtStyle} onChange={(v) => set({ localArtStyle: v })} rows={3} />
          </Field>
          <StyleRefs />
          <ArcsEditor />
        </div>

        <div>
          <div className="pane-head">
            <h2>{t('story.chapters.title')}</h2>
            <button onClick={() => openChapter(addChapter())}>{t('story.chapters.add')}</button>
          </div>
          {groupByArc(project.chapters, project.arcs).map(({ arc, items }) => (
            <div key={arc?.id ?? 'none'} className="arc-group">
              {project.arcs.length > 0 && (
                <h3 className="arc-head">
                  {arc ? arc.title : t('story.arcs.noArc')}
                  {arc?.timeframe && <span className="li-sub"> · {arc.timeframe}</span>}
                </h3>
              )}
              {items.map(({ ch, i }) => (
                <ChapterCard key={ch.id} ch={ch} i={i} openChapter={openChapter} move={move} />
              ))}
            </div>
          ))}
          {!project.chapters.length && <Empty>{t('story.chapters.empty')}</Empty>}

          <div className="ai-box">
            <div className="pane-head">
              <h3>{t('story.ideas.title')}</h3>
              <button onClick={suggest}>{t('story.ideas.suggest')}</button>
            </div>
            <p className="hint">{t('story.ideas.hint')}</p>
            {ideas.map((idea, k) => (
              <div key={k} className="card">
                <strong>{idea.title}</strong>
                <p>{idea.goal}</p>
                <p className="hint">{idea.why}</p>
                <button
                  onClick={() => {
                    const id = addChapter(idea.title, idea.goal);
                    setIdeas([]);
                    openChapter(id);
                  }}
                >
                  {t('story.ideas.use')}
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Chapters in their order, grouped by consecutive arc. */
function groupByArc(chapters: Chapter[], arcs: Arc[]): { arc: Arc | null; items: { ch: Chapter; i: number }[] }[] {
  const groups: { arc: Arc | null; items: { ch: Chapter; i: number }[] }[] = [];
  chapters.forEach((ch, i) => {
    const arc = arcs.find((a) => a.id === ch.arcId) ?? null;
    const last = groups[groups.length - 1];
    if (last && last.arc?.id === arc?.id) last.items.push({ ch, i });
    else groups.push({ arc, items: [{ ch, i }] });
  });
  return groups;
}

function ChapterCard({ ch, i, openChapter, move }: { ch: Chapter; i: number; openChapter: (id: string) => void; move: (i: number, dir: -1 | 1) => void }) {
  const { project, update } = useStore();
  const setCh = (fn: (c: Chapter) => void) =>
    update((d) => {
      fn(d.chapters[i]);
    });
  return (
    <div className="card chapter-card">
      <div className="card-head">
        <strong>
          {i + 1}. {ch.title}
        </strong>
        <span className="li-sub">
          {ch.timeframe && `${ch.timeframe} · `}
          {t('story.chapters.pages', { count: ch.pages.length })} · {t('story.chapters.panels', { count: ch.pages.reduce((n, p) => n + p.panels.length, 0) })}
        </span>
      </div>
      <Field label={t('story.chapters.goal')}>
        <TextArea value={ch.goal} rows={2} onChange={(v) => setCh((c) => void (c.goal = v))} />
      </Field>
      <div className="row">
        {project.arcs.length > 0 && (
          <Field label={t('story.chapters.arc')}>
            <select value={ch.arcId ?? ''} onChange={(e) => setCh((c) => void (c.arcId = e.target.value || null))}>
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
          <TextInput value={ch.timeframe} onChange={(v) => setCh((c) => void (c.timeframe = v))} placeholder={t('story.chapters.timeframePlaceholder')} />
        </Field>
      </div>
      {ch.summary && <p className="summary">{t('story.chapters.summary', { summary: ch.summary })}</p>}
      <div className="toolbar">
        <button className="primary" onClick={() => openChapter(ch.id)}>
          {t('story.chapters.open')}
        </button>
        <button className="ghost" onClick={() => move(i, -1)} title={t('story.chapters.moveUp')}>
          ↑
        </button>
        <button className="ghost" onClick={() => move(i, 1)} title={t('story.chapters.moveDown')}>
          ↓
        </button>
        <button
          className="ghost danger"
          onClick={() => {
            if (confirm(t('story.chapters.confirmDelete', { title: ch.title })))
              update((d) => {
                d.chapters.splice(i, 1);
              });
          }}
        >
          {t('story.chapters.delete')}
        </button>
      </div>
    </div>
  );
}

function ArcsEditor() {
  const { project, update } = useStore();
  const setArc = (id: string, patch: Partial<Arc>) =>
    update((d) => {
      Object.assign(d.arcs.find((a) => a.id === id)!, patch);
    });
  const moveArc = (i: number, dir: -1 | 1) =>
    update((d) => {
      const j = i + dir;
      if (j < 0 || j >= d.arcs.length) return;
      [d.arcs[i], d.arcs[j]] = [d.arcs[j], d.arcs[i]];
    });
  return (
    <div className="arcs">
      <div className="pane-head">
        <h3>{t('story.arcs.title')}</h3>
        <button onClick={() => update((d) => void d.arcs.push(newArc({ title: t('story.arcs.defaultTitle', { n: d.arcs.length + 1 }) })))}>
          {t('story.arcs.add')}
        </button>
      </div>
      <p className="hint">{t('story.arcs.hint')}</p>
      {project.arcs.map((a, i) => (
        <div key={a.id} className="card">
          <div className="row">
            <Field label={t('story.arcs.name')}>
              <TextInput value={a.title} onChange={(v) => setArc(a.id, { title: v })} />
            </Field>
            <Field label={t('story.arcs.timeframe')}>
              <TextInput value={a.timeframe} onChange={(v) => setArc(a.id, { timeframe: v })} placeholder={t('story.arcs.timeframePlaceholder')} />
            </Field>
          </div>
          <Field label={t('story.arcs.summary')}>
            <TextArea value={a.summary} onChange={(v) => setArc(a.id, { summary: v })} rows={3} />
          </Field>
          <div className="toolbar tight">
            <span className="li-sub">{t('story.arcs.chapters', { count: project.chapters.filter((c) => c.arcId === a.id).length })}</span>
            <span className="spacer" />
            <button className="ghost tiny" onClick={() => moveArc(i, -1)}>
              ↑
            </button>
            <button className="ghost tiny" onClick={() => moveArc(i, 1)}>
              ↓
            </button>
            <button
              className="ghost tiny danger"
              onClick={() => {
                if (confirm(t('story.arcs.confirmDelete', { title: a.title }))) update((d) => removeArc(d, a.id));
              }}
            >
              {t('story.chapters.delete')}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

/** Style reference images: upload your own or pick any image of the project. */
function StyleRefs() {
  const { project, update } = useStore();
  const [picking, setPicking] = useState(false);
  const refs = project.story.styleRefs;
  const setRefs = (fn: (list: ImageRef[]) => ImageRef[]) =>
    update((d) => {
      d.story.styleRefs = fn(d.story.styleRefs);
    });
  const candidates = [...allImages(project).values()].filter((img) => !refs.some((r) => r.id === img.id));
  return (
    <div className="style-refs">
      <h3>{t('story.style.title')}</h3>
      <p className="hint">{t('story.style.hint')}</p>
      <ImageGallery
        images={refs}
        onSelect={() => {}}
        onRemove={(id) => setRefs((list) => list.filter((x) => x.id !== id))}
        onAdd={(imgs) => setRefs((list) => [...list, ...imgs].slice(0, 3))}
        emptyText={t('story.style.empty')}
        versionsLabel={t('story.style.count', { count: refs.length })}
      />
      {refs.length < 3 && candidates.length > 0 && (
        <button className="ghost" onClick={() => setPicking(!picking)}>
          {picking ? t('story.style.pickClose') : t('story.style.pick')}
        </button>
      )}
      {picking && (
        <div className="thumb-grid picker">
          {candidates.map((img) => (
            <Thumb
              key={img.id}
              img={img}
              onClick={() => {
                setRefs((list) => [...list, img].slice(0, 3));
                setPicking(false);
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
