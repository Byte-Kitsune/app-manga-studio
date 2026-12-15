import { useRef, useState } from 'react';
import { useStore } from '../store';
import type { ImageRef, WorldEntry, WorldKind } from '../types';
import { WORLD_KINDS, uid } from '../types';
import { Empty, Field, Lightbox, NumSelect, TextArea, TextInput, Thumb } from '../ui';
import { estimateImageCost } from '../lib/cost';
import { uploadImage } from '../lib/api';
import { llm, parseJson } from '../lib/llm';
import { STORY_SYSTEM, worldDraftPrompt } from '../lib/prompts';
import { t } from '../i18n';
import { worldKindLabel } from '../i18n/labels';

export function WorldView() {
  const { project, update } = useStore();
  const [selectedId, setSelectedId] = useState<string | null>(project.world[0]?.id ?? null);
  const [filter, setFilter] = useState<WorldKind | 'all'>('all');
  const selected = project.world.find((w) => w.id === selectedId) ?? null;

  const add = () => {
    const w: WorldEntry = { id: uid(), kind: filter === 'all' ? 'location' : filter, name: t('world.defaultName'), description: '', visual: '', images: [] };
    update((d) => {
      d.world.push(w);
    });
    setSelectedId(w.id);
  };

  const list = project.world.filter((w) => filter === 'all' || w.kind === filter);

  return (
    <div className="split">
      <aside className="list-pane">
        <div className="pane-head">
          <h2>{t('world.title')}</h2>
          <button onClick={add}>{t('world.add')}</button>
        </div>
        <select value={filter} onChange={(e) => setFilter(e.target.value as WorldKind | 'all')}>
          <option value="all">{t('world.allKinds')}</option>
          {WORLD_KINDS.map((k) => (
            <option key={k.id} value={k.id}>
              {worldKindLabel(k.id)}
            </option>
          ))}
        </select>
        {list.map((w) => {
          const img = w.images.find((i) => i.id === w.canonicalImageId);
          return (
            <div key={w.id} className={`list-item ${w.id === selectedId ? 'active' : ''}`} onClick={() => setSelectedId(w.id)}>
              {img ? <Thumb img={img} className="mini" /> : <div className="thumb mini thumb-empty">·</div>}
              <div>
                <div className="li-title">{w.name}</div>
                <div className="li-sub">{worldKindLabel(w.kind)}</div>
              </div>
            </div>
          );
        })}
        {!list.length && <Empty>{t('world.emptyList')}</Empty>}
      </aside>
      <section className="detail-pane">{selected ? <WorldEditor key={selected.id} w={selected} /> : <Empty>{t('world.noneSelected')}</Empty>}</section>
    </div>
  );
}

function WorldEditor({ w }: { w: WorldEntry }) {
  const { project, update, run, settings, addCost, generate: generateOnServer } = useStore();
  const [idea, setIdea] = useState('');
  const [variants, setVariants] = useState(1);
  const [lightbox, setLightbox] = useState<ImageRef | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const visualKind = w.kind === 'location' || w.kind === 'object' || w.kind === 'creature' || w.kind === 'faction';

  const set = (patch: Partial<WorldEntry>) =>
    update((d) => {
      Object.assign(d.world.find((x) => x.id === w.id)!, patch);
    });

  const addImages = (imgs: ImageRef[]) =>
    update((d) => {
      const e = d.world.find((x) => x.id === w.id)!;
      e.images.unshift(...imgs);
      if (!e.canonicalImageId) e.canonicalImageId = imgs[0].id;
    });

  const draft = () =>
    run(t('world.draft.job', { name: w.name }), async () => {
      const { text, cost, via } = await llm(STORY_SYSTEM, worldDraftPrompt(project, w, idea), { temperature: 0.9 });
      addCost('text', cost, t('world.draft.cost', { name: w.name }), via);
      const r = parseJson<Partial<WorldEntry>>(text);
      set({ name: r.name || w.name, description: r.description ?? w.description, visual: r.visual ?? w.visual });
    });

  const generate = () =>
    run(t('world.image.job', { name: w.name }), async () => {
      // The server generates, attaches the images and books the cost.
      await generateOnServer({ kind: 'world', worldId: w.id, numImages: variants });
    });

  const remove = () => {
    if (!confirm(t('world.editor.confirmDelete', { name: w.name }))) return;
    update((d) => {
      d.world = d.world.filter((x) => x.id !== w.id);
      d.chapters.forEach((ch) => ch.pages.forEach((pg) => pg.panels.forEach((pn) => (pn.worldIds = pn.worldIds.filter((id) => id !== w.id)))));
    });
  };

  const canonical = w.images.find((i) => i.id === w.canonicalImageId);

  return (
    <div className="editor">
      <div className="editor-head">
        <h2>{w.name}</h2>
        <button className="danger ghost" onClick={remove}>
          {t('world.editor.delete')}
        </button>
      </div>
      <div className="two-col">
        <div>
          <div className="row">
            <Field label={t('world.fields.name')}>
              <TextInput value={w.name} onChange={(v) => set({ name: v })} />
            </Field>
            <Field label={t('world.fields.kind')}>
              <select value={w.kind} onChange={(e) => set({ kind: e.target.value as WorldKind })}>
                {WORLD_KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {worldKindLabel(k.id)}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label={t('world.fields.description')} hint={t('world.fields.descriptionHint')}>
            <TextArea value={w.description} onChange={(v) => set({ description: v })} rows={6} />
          </Field>
          {visualKind && (
            <Field label={t('world.fields.visual')} hint={t('world.fields.visualHint')}>
              <TextArea value={w.visual} onChange={(v) => set({ visual: v })} rows={3} />
            </Field>
          )}
          <div className="ai-box">
            <Field label={t('world.draft.label')}>
              <TextArea value={idea} onChange={setIdea} rows={2} />
            </Field>
            <button onClick={draft}>{t('world.draft.button')}</button>
          </div>
        </div>
        <div>
          {visualKind ? (
            <>
              <h3>{t('world.image.title')}</h3>
              {canonical ? (
                <Thumb img={canonical} className="hero" onClick={() => setLightbox(canonical)} />
              ) : (
                <Empty>{t('world.image.empty')}</Empty>
              )}
              <div className="toolbar">
                <button className="primary" onClick={generate}>
                  {t('world.image.generate')}
                </button>
                <NumSelect value={variants} onChange={setVariants} options={[1, 2, 3, 4]} />
                <span className="cost">≈ ${estimateImageCost(settings, variants).toFixed(2)}</span>
                <button className="ghost" onClick={() => fileRef.current?.click()}>
                  {t('world.image.upload')}
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (f) addImages([await uploadImage(f, f.name)]);
                  }}
                />
              </div>
              <div className="thumb-grid">
                {w.images.map((i) => (
                  <div key={i.id} className="thumb-wrap">
                    <Thumb img={i} selected={i.id === w.canonicalImageId} onClick={() => set({ canonicalImageId: i.id })} />
                    <div className="thumb-actions">
                      <button className="ghost tiny" onClick={() => setLightbox(i)}>
                        {t('world.image.enlarge')}
                      </button>
                      <button
                        className="ghost tiny"
                        title={t('world.image.remove')}
                        onClick={() =>
                          update((d) => {
                            const e = d.world.find((x) => x.id === w.id)!;
                            e.images = e.images.filter((x) => x.id !== i.id);
                            if (e.canonicalImageId === i.id) e.canonicalImageId = e.images[0]?.id;
                          })
                        }
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <Empty>{t('world.image.noImage')}</Empty>
          )}
        </div>
      </div>
      <Lightbox img={lightbox} onClose={() => setLightbox(null)} />
    </div>
  );
}
