import { useMemo, useState } from 'react';
import { useStore } from '../../store';
import type { Chapter, Panel, Project } from '../../types';
import { SHOTS } from '../../types';
import { t } from '../../i18n';
import { shotLabel } from '../../i18n/labels';
import { TextArea } from '../../ui';
import { llm, parseJson } from '../../lib/llm';
import { diffChapter, ripplePrompt, snapshotChapter, STORY_SYSTEM } from '../../lib/prompts';
import { cleanDialogue, cleanIds, cleanShot, panelFromRaw, type RawPanel } from '../../lib/sanitize';
import { findPanel } from '../../lib/imageJobs';
import { markVisualChange } from '../../lib/projectOps';

interface PanelChange extends RawPanel {
  panelId: string;
  reason: string;
}
interface NewPanel extends RawPanel {
  afterPanelId: string;
  reason: string;
}
interface RippleResult {
  summary: string;
  panelChanges?: PanelChange[];
  newPanels?: NewPanel[];
  removePanels?: { panelId: string; reason: string }[];
  chapterGoalChanges?: { chapterId: string; goal: string; reason: string }[];
}

type Item =
  | { key: string; type: 'change'; data: PanelChange }
  | { key: string; type: 'new'; data: NewPanel }
  | { key: string; type: 'remove'; data: { panelId: string; reason: string } }
  | { key: string; type: 'goal'; data: { chapterId: string; goal: string; reason: string } };

function where(p: Project, chId: string, panelId: string) {
  const f = findPanel(p, chId, panelId);
  return f ? t('chapter.ripple.where', { page: f.pageIndex + 1, panel: f.panelIndex + 1 }) : t('chapter.ripple.unknownPanel');
}

export function RippleDrawer({ chapter, chIndex, onClose }: { chapter: Chapter; chIndex: number; onClose: () => void }) {
  const { project, update, run, settings, addCost } = useStore();
  const [instruction, setInstruction] = useState('');
  const [result, setResult] = useState<RippleResult | null>(null);
  const [checked, setChecked] = useState<Record<string, boolean>>({});
  const diff = useMemo(() => diffChapter(project, chapter), [project, chapter]);

  const items: Item[] = useMemo(() => {
    if (!result) return [];
    return [
      ...(result.panelChanges ?? []).map((d, i) => ({ key: `c${i}`, type: 'change' as const, data: d })),
      ...(result.newPanels ?? []).map((d, i) => ({ key: `n${i}`, type: 'new' as const, data: d })),
      ...(result.removePanels ?? []).map((d, i) => ({ key: `r${i}`, type: 'remove' as const, data: d })),
      ...(result.chapterGoalChanges ?? []).map((d, i) => ({ key: `g${i}`, type: 'goal' as const, data: d })),
    ];
  }, [result]);

  const check = () =>
    run(t('chapter.ripple.job'), async () => {
      if (!diff.text && !instruction.trim())
        throw new Error(t('chapter.ripple.nothingToCheck'));
      const { text, cost, via } = await llm(STORY_SYSTEM, ripplePrompt(project, chIndex, diff.text, instruction), { temperature: 0.5 });
      addCost('text', cost, t('chapter.ripple.cost'), via);
      const r = parseJson<RippleResult>(text);
      setResult(r);
      const all: Record<string, boolean> = {};
      [...(r.panelChanges ?? []).map((_, i) => `c${i}`), ...(r.newPanels ?? []).map((_, i) => `n${i}`), ...(r.removePanels ?? []).map((_, i) => `r${i}`), ...(r.chapterGoalChanges ?? []).map((_, i) => `g${i}`)].forEach((k) => (all[k] = true));
      setChecked(all);
    });

  const markSynced = () =>
    update((d) => {
      const ch = d.chapters.find((c) => c.id === chapter.id)!;
      ch.baseline = snapshotChapter(ch);
    });

  const apply = () => {
    const chosen = items.filter((it) => checked[it.key]);
    update((d) => {
      const ch = d.chapters.find((c) => c.id === chapter.id)!;
      for (const it of chosen) {
        if (it.type === 'change') {
          const f = findPanel(d, chapter.id, it.data.panelId);
          if (!f) continue;
          const pn: Panel = f.panel;
          const raw = it.data;
          let visual = false;
          if (raw.description !== undefined) {
            pn.description = String(raw.description);
            visual = true;
          }
          if (raw.shot !== undefined) {
            pn.shot = cleanShot(raw.shot);
            visual = true;
          }
          if (raw.characterIds !== undefined) {
            pn.characterIds = cleanIds(d, raw.characterIds, 'char').slice(0, 3);
            visual = true;
          }
          if (raw.worldIds !== undefined) {
            pn.worldIds = cleanIds(d, raw.worldIds, 'world');
            visual = true;
          }
          if (raw.dialogue !== undefined) pn.dialogue = cleanDialogue(d, raw.dialogue);
          if (raw.sfx !== undefined) pn.sfx = String(raw.sfx);
          if (visual) markVisualChange(pn);
        } else if (it.type === 'new') {
          const f = findPanel(d, chapter.id, it.data.afterPanelId);
          if (!f) continue;
          f.page.panels.splice(f.panelIndex + 1, 0, panelFromRaw(d, it.data));
        } else if (it.type === 'remove') {
          const f = findPanel(d, chapter.id, it.data.panelId);
          if (f) f.page.panels.splice(f.panelIndex, 1);
        } else if (it.type === 'goal') {
          const target = d.chapters.find((c) => c.id === it.data.chapterId);
          if (target) target.goal = it.data.goal;
        }
      }
      ch.baseline = snapshotChapter(ch);
    });
    setResult(null);
    onClose();
  };

  const describe = (it: Item) => {
    switch (it.type) {
      case 'change': {
        const f = findPanel(project, chapter.id, it.data.panelId);
        const d = it.data;
        return (
          <>
            <div className="ri-title">{t('chapter.ripple.change', { where: where(project, chapter.id, d.panelId) })}</div>
            {d.description !== undefined && (
              <div className="ri-diff">
                <del>{f?.panel.description}</del>
                <ins>{d.description}</ins>
              </div>
            )}
            {d.shot !== undefined && <div className="ri-line">{t('chapter.ripple.shot', { shot: SHOTS.some((s) => s.id === d.shot) ? shotLabel(d.shot) : String(d.shot) })}</div>}
            {d.dialogue !== undefined && (
              <div className="ri-diff">
                <del>{f?.panel.dialogue.map((x) => x.text).join(' / ') || t('chapter.ripple.noText')}</del>
                <ins>{d.dialogue.map((x) => x.text).join(' / ') || t('chapter.ripple.noText')}</ins>
              </div>
            )}
            {d.sfx !== undefined && <div className="ri-line">{t('chapter.ripple.sfx', { sfx: d.sfx || t('chapter.ripple.none') })}</div>}
            {d.characterIds !== undefined && (
              <div className="ri-line">
                {t('chapter.ripple.characters', {
                  names: cleanIds(project, d.characterIds, 'char').map((id) => project.characters.find((c) => c.id === id)?.name).join(', ') || '–',
                })}
              </div>
            )}
          </>
        );
      }
      case 'new':
        return (
          <>
            <div className="ri-title">{t('chapter.ripple.newPanel', { where: where(project, chapter.id, it.data.afterPanelId) })}</div>
            <div className="ri-line">{it.data.description}</div>
          </>
        );
      case 'remove':
        return <div className="ri-title">{t('chapter.ripple.remove', { where: where(project, chapter.id, it.data.panelId) })}</div>;
      case 'goal': {
        const target = project.chapters.find((c) => c.id === it.data.chapterId);
        return (
          <>
            <div className="ri-title">{t('chapter.ripple.goal', { title: target?.title ?? '?' })}</div>
            <div className="ri-diff">
              <del>{target?.goal}</del>
              <ins>{it.data.goal}</ins>
            </div>
          </>
        );
      }
    }
  };

  return (
    <div className="drawer">
      <div className="pane-head">
        <h3>{t('chapter.ripple.title')}</h3>
        <button className="ghost tiny" onClick={onClose}>
          ✕
        </button>
      </div>
      {!result ? (
        <>
          <p className="hint">
            {t('chapter.ripple.intro')}
          </p>
          {chapter.baseline ? (
            diff.text ? (
              <details open>
                <summary>{t('chapter.ripple.changes', { count: diff.text.split('\n\n').length })}</summary>
                <pre className="diff">{diff.text}</pre>
              </details>
            ) : (
              <p className="hint">{t('chapter.ripple.noChanges')}</p>
            )
          ) : (
            <p className="warn">{t('chapter.ripple.noBaseline')}</p>
          )}
          <TextArea
            value={instruction}
            onChange={setInstruction}
            rows={3}
            placeholder={t('chapter.ripple.placeholder')}
          />
          <div className="toolbar">
            <button className="primary" onClick={check}>
              {t('chapter.ripple.run')}
            </button>
            <button className="ghost" onClick={markSynced}>
              {t('chapter.ripple.markSynced')}
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="summary">{result.summary}</p>
          {!items.length && <p className="hint">{t('chapter.ripple.noAdjustments')}</p>}
          {items.map((it) => (
            <label key={it.key} className={`ripple-item ${checked[it.key] ? '' : 'off'}`}>
              <input type="checkbox" checked={!!checked[it.key]} onChange={(e) => setChecked({ ...checked, [it.key]: e.target.checked })} />
              <div>
                {describe(it)}
                <div className="hint">{it.data.reason}</div>
              </div>
            </label>
          ))}
          <div className="toolbar">
            <button className="primary" onClick={apply}>
              {t('chapter.ripple.apply')}
            </button>
            <button className="ghost" onClick={() => setResult(null)}>
              {t('chapter.ripple.discard')}
            </button>
          </div>
          <p className="hint">{t('chapter.ripple.staleHint')}</p>
        </>
      )}
    </div>
  );
}
