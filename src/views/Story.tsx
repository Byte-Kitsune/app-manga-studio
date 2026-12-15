import { useState } from 'react';
import { useStore } from '../store';
import type { Chapter, StoryBible } from '../types';
import { uid } from '../types';
import { Empty, Field, TextArea, TextInput } from '../ui';
import { llm, parseJson } from '../lib/llm';
import { nextChapterIdeasPrompt, STORY_SYSTEM } from '../lib/prompts';
import { t } from '../i18n';

interface Idea {
  title: string;
  goal: string;
  why: string;
}

const STORY_LANGUAGES = ['English', 'German', 'Japanese', 'French', 'Spanish'];

export function newChapter(title = '', goal = ''): Chapter {
  return { id: uid(), title, goal, summary: '', pages: [] };
}

export function StoryView({ openChapter }: { openChapter: (id: string) => void }) {
  const { project, update, run, settings, addCost } = useStore();
  const s = project.story;
  const [ideas, setIdeas] = useState<Idea[]>([]);

  const set = (patch: Partial<StoryBible>) =>
    update((d) => {
      Object.assign(d.story, patch);
    });

  const addChapter = (title = '', goal = '') => {
    const ch = newChapter(title || t('story.chapters.defaultTitle', { n: project.chapters.length + 1 }), goal);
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
            <TextArea value={s.artStyle} onChange={(v) => set({ artStyle: v })} rows={3} />
          </Field>
        </div>

        <div>
          <div className="pane-head">
            <h2>{t('story.chapters.title')}</h2>
            <button onClick={() => openChapter(addChapter())}>{t('story.chapters.add')}</button>
          </div>
          {project.chapters.map((ch, i) => (
            <div key={ch.id} className="card chapter-card">
              <div className="card-head">
                <strong>
                  {i + 1}. {ch.title}
                </strong>
                <span className="li-sub">
                  {t('story.chapters.pages', { count: ch.pages.length })} ·{' '}
                  {t('story.chapters.panels', { count: ch.pages.reduce((n, p) => n + p.panels.length, 0) })}
                </span>
              </div>
              <Field label={t('story.chapters.goal')}>
                <TextArea
                  value={ch.goal}
                  rows={2}
                  onChange={(v) =>
                    update((d) => {
                      d.chapters[i].goal = v;
                    })
                  }
                />
              </Field>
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
