import { useState } from 'react';
import { useStore } from '../../store';
import type { Dialogue, ImageRef, Panel, PanelFill, StripGap, StripLook, Variant } from '../../types';
import { DIALOGUE_KINDS, PANEL_FILLS, SHOTS, STRIP_ASPECTS, uid } from '../../types';
import { stripOf } from '../../lib/strip';
import { t, type MessageKey } from '../../i18n';
import { dialogueKindLabel, shotLabel } from '../../i18n/labels';
import { Field, Lightbox, NumSelect, TextArea, TextInput, Thumb } from '../../ui';
import { estimateImageCost, estimateSketchCost } from '../../lib/cost';
import { findPanel } from '../../lib/imageJobs';
import { markVisualChange, variantHasImage } from '../../lib/projectOps';
import { SystemWindowPreview } from '../shared';

const VISUAL_FIELDS: (keyof Panel)[] = ['description', 'shot', 'characterIds', 'worldIds', 'variantIds'];

export function usePanelActions(chapterId: string) {
  const { update, run, generate: generateOnServer } = useStore();

  const patchPanel = (panelId: string, patch: Partial<Panel>) =>
    update((d) => {
      const f = findPanel(d, chapterId, panelId);
      if (!f) return;
      Object.assign(f.panel, patch);
      if (VISUAL_FIELDS.some((k) => k in patch)) markVisualChange(f.panel);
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

  const sketch = (panelId: string) =>
    run(t('chapter.inspector.sketchJob'), async () => {
      await generateOnServer({ kind: 'panel', chapterId, panelId, sketch: true });
      return true;
    });

  return { patchPanel, generate, refine, sketch };
}

export function PanelInspector({ chapterId, panel, panelNumber, onMove, onDelete }: {
  chapterId: string;
  panel: Panel;
  panelNumber: string;
  onMove: (dir: -1 | 1) => void;
  onDelete: () => void;
}) {
  const { project, settings } = useStore();
  const { patchPanel, generate, refine, sketch } = usePanelActions(chapterId);
  const [variants, setVariants] = useState(2);
  const [instruction, setInstruction] = useState('');
  const [lightbox, setLightbox] = useState<ImageRef | null>(null);
  const set = (patch: Partial<Panel>) => patchPanel(panel.id, patch);

  const setDialogue = (id: string, patch: Partial<Dialogue>) =>
    set({ dialogue: panel.dialogue.map((d) => (d.id === id ? { ...d, ...patch } : d)) });

  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  /** Toggles a character/world entry and drops its variant choice when it leaves the panel. */
  const toggleIn = (key: 'characterIds' | 'worldIds', id: string) => {
    const list = toggle(panel[key], id);
    const variantIds = { ...panel.variantIds };
    if (!list.includes(id)) delete variantIds[id];
    set({ [key]: list, variantIds });
  };

  const setVariant = (ownerId: string, variantId: string) => {
    const variantIds = { ...panel.variantIds };
    if (variantId) variantIds[ownerId] = variantId;
    else delete variantIds[ownerId];
    set({ variantIds });
  };

  const setKind = (d: Dialogue, kind: Dialogue['kind']) =>
    setDialogue(d.id, kind === 'system' ? { kind, speakerId: null, system: d.system ?? { title: 'STATUS' } } : { kind, system: undefined });

  // Entries in this panel that have variants to choose from.
  const withVariants: { id: string; name: string; variants: Variant[] }[] = [
    ...panel.characterIds.map((id) => project.characters.find((c) => c.id === id)),
    ...panel.worldIds.map((id) => project.world.find((w) => w.id === id)),
  ].flatMap((e) => (e && e.variants.length ? [{ id: e.id, name: e.name, variants: e.variants }] : []));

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

      {project.story.format === 'webtoon' && (
        <StripFields
          strip={stripOf(panel)}
          onChange={(strip, aspectChanged) =>
            set({
              strip,
              ...(aspectChanged && panel.selectedImageId ? { imageStale: true } : {}),
              ...(aspectChanged && panel.sketch ? { sketchStale: true } : {}),
            })
          }
        />
      )}

      <Field label={t('chapter.inspector.characters')} hint={t('chapter.inspector.charactersHint')}>
        <div className="chips">
          {project.characters.map((c) => (
            <button
              key={c.id}
              className={`chip ${panel.characterIds.includes(c.id) ? 'on' : ''}`}
              onClick={() => toggleIn('characterIds', c.id)}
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
            <button key={w.id} className={`chip ${panel.worldIds.includes(w.id) ? 'on' : ''}`} onClick={() => toggleIn('worldIds', w.id)}>
              {w.name}
            </button>
          ))}
        </div>
      </Field>

      {withVariants.length > 0 && (
        <Field label={t('chapter.inspector.looks')} hint={t('chapter.inspector.looksHint')}>
          {withVariants.map((e) => (
            <div key={e.id} className="row tight look-row">
              <span className="look-name">{e.name}</span>
              <select value={panel.variantIds[e.id] ?? ''} onChange={(ev) => setVariant(e.id, ev.target.value)}>
                <option value="">{t('chapter.inspector.baseLook')}</option>
                {e.variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                    {variantHasImage(v) ? '' : ` ${t('chapter.inspector.noVariantImage')}`}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </Field>
      )}

      <h4>{t('chapter.inspector.text')}</h4>
      {panel.dialogue.map((d, k) => (
        <div key={d.id} className="dialogue-row">
          <div className="row tight">
            {d.kind !== 'system' && (
              <select value={d.speakerId ?? ''} onChange={(e) => setDialogue(d.id, { speakerId: e.target.value || null })}>
                <option value="">{t('chapter.inspector.narrator')}</option>
                {project.characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            <select value={d.kind} onChange={(e) => setKind(d, e.target.value as Dialogue['kind'])}>
              {DIALOGUE_KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {dialogueKindLabel(k.id)}
                </option>
              ))}
            </select>
            {k > 0 && d.kind !== 'system' && (
              <button
                className={`ghost tiny${d.chain ? ' active' : ''}`}
                title={t('chapter.inspector.chain')}
                aria-pressed={!!d.chain}
                onClick={() => setDialogue(d.id, { chain: !d.chain || undefined })}
              >
                ⛓
              </button>
            )}
            <button className="ghost tiny" title={t('chapter.inspector.resetPosition')} onClick={() => setDialogue(d.id, { pos: undefined })}>
              ⟲
            </button>
            <button className="ghost tiny" onClick={() => set({ dialogue: panel.dialogue.filter((x) => x.id !== d.id) })}>
              ✕
            </button>
          </div>
          {d.kind === 'system' && <SystemFields d={d} onChange={(system) => setDialogue(d.id, { system })} />}
          <TextArea
            value={d.text}
            onChange={(v) => setDialogue(d.id, { text: v })}
            rows={d.kind === 'system' ? 3 : 2}
            placeholder={d.kind === 'system' ? t('chapter.inspector.system.textPlaceholder') : undefined}
          />
          {d.kind === 'system' && <SystemWindowPreview project={project} dialogue={d} width={300} />}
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
      <Field label={t('chapter.inspector.fill.label')} hint={t('chapter.inspector.fill.hint')}>
        <select
          value={panel.fill ?? ''}
          onChange={(e) => set({ fill: (e.target.value || undefined) as PanelFill | undefined })}
        >
          <option value="">{t('chapter.inspector.fill.none')}</option>
          {PANEL_FILLS.map((f) => (
            <option key={f} value={f}>
              {t(FILL_LABELS[f])}
            </option>
          ))}
        </select>
      </Field>
      {panel.fill ? (
        <p className="hint">{t('chapter.inspector.fill.noImage')}</p>
      ) : (
      <>
      <label className="check">
        <input type="checkbox" checked={panel.useContinuity} onChange={(e) => set({ useContinuity: e.target.checked })} />
        {t('chapter.inspector.continuity')}
      </label>
      <div className="toolbar">
        <button onClick={() => sketch(panel.id)}>{panel.sketch ? t('chapter.inspector.resketch') : t('chapter.inspector.sketch')}</button>
        <span className="cost">≈ ${estimateSketchCost(settings, 1).toFixed(3)}</span>
      </div>
      {panel.sketch && (
        <div className="thumb-grid small">
          <div className="thumb-wrap">
            <Thumb img={panel.sketch} onClick={() => setLightbox(panel.sketch!)} />
            <div className="thumb-actions">
              <button className="ghost tiny" onClick={() => set({ sketch: undefined, sketchStale: undefined })}>
                ✕
              </button>
            </div>
          </div>
        </div>
      )}
      {panel.sketch && <p className={panel.sketchStale ? 'warn' : 'hint'}>{t(panel.sketchStale ? 'chapter.inspector.sketchStale' : 'chapter.inspector.sketchHint')}</p>}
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
      </>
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

function SystemFields({ d, onChange }: { d: Dialogue; onChange: (s: NonNullable<Dialogue['system']>) => void }) {
  const { project } = useStore();
  const sys = d.system ?? { title: 'STATUS' };
  const st = sys.status;
  const owner = st ? project.characters.find((c) => c.id === st.characterId) : undefined;
  const withStatus = project.characters.filter((c) => c.statuses.length);
  return (
    <div className="system-fields">
      <div className="row tight">
        <input value={sys.title} onChange={(e) => onChange({ ...sys, title: e.target.value })} placeholder="STATUS" list="system-titles" />
        <select value={sys.style ?? 'light'} onChange={(e) => onChange({ ...sys, style: e.target.value === 'dark' ? 'dark' : undefined })}>
          <option value="light">{t('chapter.inspector.system.light')}</option>
          <option value="dark">{t('chapter.inspector.system.dark')}</option>
        </select>
        <datalist id="system-titles">
          {['STATUS', 'NEW SKILL', 'LEVEL UP', 'QUEST', 'APPRAISAL', 'SYSTEM'].map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
      </div>
      <div className="row tight">
        <select
          value={st?.characterId ?? ''}
          onChange={(e) => {
            const c = project.characters.find((x) => x.id === e.target.value);
            const snap = c?.statuses[c.statuses.length - 1];
            onChange({ ...sys, status: c && snap ? { characterId: c.id, snapshotId: snap.id, full: st?.full ?? false } : undefined });
          }}
        >
          <option value="">{t('chapter.inspector.system.noStatus')}</option>
          {withStatus.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {owner && st && (
          <select value={st.snapshotId} onChange={(e) => onChange({ ...sys, status: { ...st, snapshotId: e.target.value } })}>
            {owner.statuses.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        )}
      </div>
      {st && (
        <label className="check" title={t('chapter.inspector.system.fullTitle')}>
          <input type="checkbox" checked={st.full} onChange={(e) => onChange({ ...sys, status: { ...st, full: e.target.checked } })} />
          {t('chapter.inspector.system.full')}
        </label>
      )}
    </div>
  );
}

const FILL_LABELS: Record<PanelFill, MessageKey> = {
  black: 'chapter.inspector.fill.black',
  white: 'chapter.inspector.fill.white',
  impact: 'chapter.inspector.fill.impact',
  structure: 'chapter.inspector.fill.structure',
};

const SLANTS: [number, MessageKey][] = [
  [-1, 'chapter.strip.slants.fallStrong'],
  [-0.5, 'chapter.strip.slants.fall'],
  [0, 'chapter.strip.slants.straight'],
  [0.5, 'chapter.strip.slants.rise'],
  [1, 'chapter.strip.slants.riseStrong'],
];
const GAPS: [StripGap, MessageKey][] = [
  [0, 'chapter.strip.gaps.tight'],
  [1, 'chapter.strip.gaps.normal'],
  [2, 'chapter.strip.gaps.beat'],
  [3, 'chapter.strip.gaps.scene'],
];

/** Webtoon: size, spacing and edges of the panel in the vertical strip. */
function StripFields({ strip, onChange }: { strip: StripLook; onChange: (s: StripLook, aspectChanged: boolean) => void }) {
  const set = (patch: Partial<StripLook>) => onChange({ ...strip, ...patch }, patch.aspect !== undefined && patch.aspect !== strip.aspect);
  const slantSelect = (value: number, key: 'slantTop' | 'slantBottom') => (
    <select value={value} onChange={(e) => set({ [key]: Number(e.target.value) })}>
      {SLANTS.map(([v, key]) => (
        <option key={v} value={v}>
          {t(key)}
        </option>
      ))}
    </select>
  );
  return (
    <div className="strip-fields">
      <div className="row">
        <Field label={t('chapter.strip.aspect')} hint={t('chapter.strip.aspectHint')}>
          <select value={strip.aspect} onChange={(e) => set({ aspect: e.target.value })}>
            {STRIP_ASPECTS.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('chapter.strip.gap')} hint={t('chapter.strip.gapHint')}>
          <select value={strip.gap} onChange={(e) => set({ gap: Number(e.target.value) as StripGap })}>
            {GAPS.map(([g, key]) => (
              <option key={g} value={g}>
                {t(key)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="row">
        <Field label={t('chapter.strip.slantTop')}>{slantSelect(strip.slantTop, 'slantTop')}</Field>
        <Field label={t('chapter.strip.slantBottom')}>{slantSelect(strip.slantBottom, 'slantBottom')}</Field>
      </div>
      <div className="row">
        <Field label={t('chapter.strip.overlay')} hint={t('chapter.strip.overlayHint')}>
          <select value={strip.overlay ?? ''} onChange={(e) => set({ overlay: (e.target.value || undefined) as StripLook['overlay'] })}>
            <option value="">{t('chapter.strip.overlayNone')}</option>
            <option value="left">{t('chapter.strip.overlayLeft')}</option>
            <option value="right">{t('chapter.strip.overlayRight')}</option>
          </select>
        </Field>
      </div>
      {!strip.overlay && (
        <label className="check">
          <input type="checkbox" checked={strip.fullWidth} onChange={(e) => set({ fullWidth: e.target.checked })} />
          {t('chapter.strip.fullWidth')}
        </label>
      )}
    </div>
  );
}
