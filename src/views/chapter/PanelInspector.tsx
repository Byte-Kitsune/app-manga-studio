import { useState } from 'react';
import { useStore } from '../../store';
import type { Dialogue, ImageRef, Panel } from '../../types';
import { DIALOGUE_KINDS, SHOTS, uid } from '../../types';
import { t } from '../../i18n';
import { dialogueKindLabel, shotLabel } from '../../i18n/labels';
import { Field, Lightbox, NumSelect, TextArea, TextInput, Thumb } from '../../ui';
import { estimateImageCost } from '../../lib/cost';
import { findPanel } from '../../lib/imageJobs';

const VISUAL_FIELDS: (keyof Panel)[] = ['description', 'shot', 'characterIds', 'worldIds'];

export function usePanelActions(chapterId: string) {
  const { update, run, generate: generateOnServer } = useStore();

  const patchPanel = (panelId: string, patch: Partial<Panel>) =>
    update((d) => {
      const f = findPanel(d, chapterId, panelId);
      if (!f) return;
      Object.assign(f.panel, patch);
      if (f.panel.selectedImageId && VISUAL_FIELDS.some((k) => k in patch)) f.panel.imageStale = true;
    });

  // The server builds the prompt from the latest project, attaches the images and books the cost.
  const generate = (panelId: string, n: number) =>
    run(t('chapter.inspector.generateJob'), async () => {
      await generateOnServer({ kind: 'panel', chapterId, panelId, numImages: n });
      return true;
    });

  const refine = (panelId: string, instruction: string, n: number) =>
    run(t('chapter.inspector.refineJob'), async () => {
      await generateOnServer({ kind: 'panel', chapterId, panelId, numImages: n, refineInstruction: instruction });
      return true;
    });

  return { patchPanel, generate, refine };
}

export function PanelInspector({ chapterId, panel, panelNumber, onMove, onDelete }: {
  chapterId: string;
  panel: Panel;
  panelNumber: string;
  onMove: (dir: -1 | 1) => void;
  onDelete: () => void;
}) {
  const { project, settings } = useStore();
  const { patchPanel, generate, refine } = usePanelActions(chapterId);
  const [variants, setVariants] = useState(2);
  const [instruction, setInstruction] = useState('');
  const [lightbox, setLightbox] = useState<ImageRef | null>(null);
  const set = (patch: Partial<Panel>) => patchPanel(panel.id, patch);

  const setDialogue = (id: string, patch: Partial<Dialogue>) =>
    set({ dialogue: panel.dialogue.map((d) => (d.id === id ? { ...d, ...patch } : d)) });

  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const missingSheets = panel.characterIds
    .map((id) => project.characters.find((c) => c.id === id))
    .filter((c) => c && !c.canonicalSheetId)
    .map((c) => c!.name);

  return (
    <div className="inspector">
      <div className="pane-head">
        <h3>{t('chapter.inspector.title', { number: panelNumber })}</h3>
        <div className="toolbar tight">
          <button className="ghost tiny" title={t('chapter.inspector.earlier')} onClick={() => onMove(-1)}>
            ◀
          </button>
          <button className="ghost tiny" title={t('chapter.inspector.later')} onClick={() => onMove(1)}>
            ▶
          </button>
          <button className="ghost tiny danger" onClick={onDelete}>
            {t('chapter.delete')}
          </button>
        </div>
      </div>

      <Field label={t('chapter.inspector.description')}>
        <TextArea value={panel.description} onChange={(v) => set({ description: v })} rows={4} />
      </Field>
      <Field label={t('chapter.inspector.shot')}>
        <select value={panel.shot} onChange={(e) => set({ shot: e.target.value })}>
          {SHOTS.map((s) => (
            <option key={s.id} value={s.id}>
              {shotLabel(s.id)}
            </option>
          ))}
        </select>
      </Field>

      <Field label={t('chapter.inspector.characters')} hint={t('chapter.inspector.charactersHint')}>
        <div className="chips">
          {project.characters.map((c) => (
            <button
              key={c.id}
              className={`chip ${panel.characterIds.includes(c.id) ? 'on' : ''}`}
              onClick={() => set({ characterIds: toggle(panel.characterIds, c.id) })}
            >
              {c.name}
            </button>
          ))}
        </div>
      </Field>
      {missingSheets.length > 0 && <p className="warn">{t('chapter.inspector.missingSheets', { names: missingSheets.join(', ') })}</p>}

      <Field label={t('chapter.inspector.world')}>
        <div className="chips">
          {project.world.map((w) => (
            <button key={w.id} className={`chip ${panel.worldIds.includes(w.id) ? 'on' : ''}`} onClick={() => set({ worldIds: toggle(panel.worldIds, w.id) })}>
              {w.name}
            </button>
          ))}
        </div>
      </Field>

      <h4>{t('chapter.inspector.text')}</h4>
      {panel.dialogue.map((d) => (
        <div key={d.id} className="dialogue-row">
          <div className="row tight">
            <select value={d.speakerId ?? ''} onChange={(e) => setDialogue(d.id, { speakerId: e.target.value || null })}>
              <option value="">{t('chapter.inspector.narrator')}</option>
              {project.characters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select value={d.kind} onChange={(e) => setDialogue(d.id, { kind: e.target.value as Dialogue['kind'] })}>
              {DIALOGUE_KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {dialogueKindLabel(k.id)}
                </option>
              ))}
            </select>
            <button className="ghost tiny" title={t('chapter.inspector.resetPosition')} onClick={() => setDialogue(d.id, { pos: undefined })}>
              ⟲
            </button>
            <button className="ghost tiny" onClick={() => set({ dialogue: panel.dialogue.filter((x) => x.id !== d.id) })}>
              ✕
            </button>
          </div>
          <TextArea value={d.text} onChange={(v) => setDialogue(d.id, { text: v })} rows={2} />
        </div>
      ))}
      <button
        className="ghost"
        onClick={() => set({ dialogue: [...panel.dialogue, { id: uid(), speakerId: panel.characterIds[0] ?? null, kind: 'speech', text: '' }] })}
      >
        {t('chapter.inspector.addBubble')}
      </button>
      <p className="hint">{t('chapter.inspector.dragHint')}</p>
      <Field label={t('chapter.inspector.sfx')}>
        <TextInput value={panel.sfx} onChange={(v) => set({ sfx: v })} placeholder={t('chapter.inspector.sfxPlaceholder')} />
      </Field>

      <h4>{t('chapter.inspector.image')}</h4>
      <label className="check">
        <input type="checkbox" checked={panel.useContinuity} onChange={(e) => set({ useContinuity: e.target.checked })} />
        {t('chapter.inspector.continuity')}
      </label>
      {panel.imageStale && <p className="warn">{t('chapter.inspector.stale')}</p>}
      <div className="toolbar">
        <button className="primary" onClick={() => generate(panel.id, variants)}>
          {panel.images.length ? t('chapter.inspector.regenerate') : t('chapter.inspector.generate')}
        </button>
        <NumSelect value={variants} onChange={setVariants} options={[1, 2, 3, 4]} />
        <span className="cost">≈ ${estimateImageCost(settings, variants).toFixed(2)}</span>
      </div>
      {panel.selectedImageId && (
        <div className="ai-box">
          <Field label={t('chapter.inspector.refine')} hint={t('chapter.inspector.refineHint')}>
            <TextArea value={instruction} onChange={setInstruction} rows={2} placeholder={t('chapter.inspector.refinePlaceholder')} />
          </Field>
          <button
            onClick={async () => {
              if (!instruction.trim()) return;
              if (await refine(panel.id, instruction, variants)) setInstruction('');
            }}
          >
            {t('chapter.inspector.refine')}
          </button>
        </div>
      )}
      {panel.images.length > 0 && (
        <div className="thumb-grid small">
          {panel.images.map((img) => (
            <div key={img.id} className="thumb-wrap">
              <Thumb img={img} selected={img.id === panel.selectedImageId} onClick={() => set({ selectedImageId: img.id, imageStale: false })} />
              <div className="thumb-actions">
                <button className="ghost tiny" onClick={() => setLightbox(img)}>
                  {t('chapter.inspector.enlarge')}
                </button>
                <button
                  className="ghost tiny"
                  onClick={() => {
                    const rest = panel.images.filter((x) => x.id !== img.id);
                    set({ images: rest, selectedImageId: panel.selectedImageId === img.id ? rest[0]?.id : panel.selectedImageId });
                  }}
                >
                  ✕
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <Lightbox img={lightbox} onClose={() => setLightbox(null)} />
    </div>
  );
}
