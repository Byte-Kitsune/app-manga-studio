import { useEffect, useState } from 'react';
import { useStore } from './store';
import { StoryView } from './views/Story';
import { CharactersView } from './views/Characters';
import { WorldView } from './views/World';
import { SettingsView } from './views/Settings';
import { Reader } from './views/Reader';
import { ChapterEditor } from './views/chapter/ChapterEditor';
import { t } from './i18n';

type Tab = 'story' | 'characters' | 'world' | 'chapter' | 'settings';

export function App() {
  const { project, secrets, jobs, toasts, undo, canUndo } = useStore();
  const [tab, setTab] = useState<Tab>(secrets.falKey.set ? 'story' : 'settings');
  const [chapterId, setChapterId] = useState<string | null>(project.chapters[0]?.id ?? null);
  const [reading, setReading] = useState(false);
  const total = project.costs.reduce((n, c) => n + c.usd, 0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !['INPUT', 'TEXTAREA'].includes(target.tagName)) {
        e.preventDefault();
        undo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo]);

  const openChapter = (id: string) => {
    setChapterId(id);
    setTab('chapter');
  };

  const tabs: [Tab, string][] = [
    ['story', t('common.tabs.story')],
    ['characters', t('common.tabs.characters', { count: project.characters.length })],
    ['world', t('common.tabs.world', { count: project.world.length })],
    ['chapter', t('common.tabs.chapter')],
    ['settings', t('common.tabs.settings')],
  ];

  if (reading) return <Reader onClose={() => setReading(false)} />;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand-mark" title={t('common.brandTitle')}>
          <span className="brand-glyph" aria-hidden="true" />
          <span className="brand-text">
            <span className="brand-name">{t('common.appName')}</span>
            <span className="brand-sub">{project.story.title}</span>
          </span>
        </div>
        <nav>
          {tabs.map(([id, label]) => (
            <button key={id} className={`tab ${tab === id ? 'active' : ''}`} onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>
        {tab === 'chapter' && project.chapters.length > 0 && (
          <select value={chapterId ?? ''} onChange={(e) => setChapterId(e.target.value)} className="chapter-select">
            {project.chapters.map((c, i) => (
              <option key={c.id} value={c.id}>
                {i + 1}. {c.title}
              </option>
            ))}
          </select>
        )}
        <span className="spacer" />
        {jobs.length > 0 && (
          <div className="jobs">
            <span className="spinner" />
            {jobs.map((j) => (
              <span key={j.id} className="job">
                {j.label}
                {j.status ? ` – ${j.status}` : ''}
              </span>
            ))}
          </div>
        )}
        <button className="ghost" onClick={() => setReading(true)} title={t('common.reader.openTitle')}>
          {t('common.reader.open')}
        </button>
        <button className="ghost" disabled={!canUndo} onClick={undo} title={t('common.undoTitle')}>
          {t('common.undo')}
        </button>
        <span className="cost-total" title={t('common.costTotalTitle')}>
          ${total.toFixed(2)}
        </span>
      </header>

      <div className="content">
        {tab === 'story' && <StoryView openChapter={openChapter} />}
        {tab === 'characters' && <CharactersView />}
        {tab === 'world' && <WorldView />}
        {tab === 'chapter' && <ChapterEditor chapterId={chapterId ?? project.chapters[0]?.id ?? null} />}
        {tab === 'settings' && <SettingsView />}
      </div>

      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.msg}
          </div>
        ))}
      </div>
    </div>
  );
}
