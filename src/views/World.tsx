import { useState } from 'react';
import { useStore } from '../store';
import type { ImageRef, Variant, WorldEntry, WorldKind } from '../types';
import { newVariant, newWorldEntry, VISUAL_WORLD_KINDS, WORLD_KINDS } from '../types';
import { Empty, Field, TextArea, TextInput, Thumb } from '../ui';
import { llm, parseJson } from '../lib/llm';
import { STORY_SYSTEM, worldDraftPrompt } from '../lib/prompts';
import { createsCycle, removeVariant, removeWorldEntry } from '../lib/projectOps';
import { t } from '../i18n';
import { worldKindLabel } from '../i18n/labels';
import { ImageGallery, VariantFields, VariantTabs, withoutImage } from './shared';

/** Entries in tree order (children under their parent) with their depth. */
function treeOrder(list: WorldEntry[]): { w: WorldEntry; depth: number }[] {
  const ids = new Set(list.map((w) => w.id));
  const children = new Map<string | null, WorldEntry[]>();
  for (const w of list) {
    const parent = w.parentId && ids.has(w.parentId) ? w.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), w]);
  }
  const out: { w: WorldEntry; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const w of children.get(parent) ?? []) {
      out.push({ w, depth });
      if (depth < 20) walk(w.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

export function WorldView() {
  const { project, update } = useStore();
  const [selectedId, setSelectedId] = useState<string | null>(project.world[0]?.id ?? null);
  const [filter, setFilter] = useState<WorldKind | 'all'>('all');
  const selected = project.world.find((w) => w.id === selectedId) ?? null;

  const add = () => {
    const w = newWorldEntry({ kind: filter === 'all' ? 'location' : filter, name: t('world.defaultName') });
    update((d) => {
      d.world.push(w);
    });
    setSelectedId(w.id);
  };

  const list = filter === 'all' ? treeOrder(project.world) : project.world.filter((w) => w.kind === filter).map((w) => ({ w, depth: 0 }));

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
        {list.map(({ w, depth }) => {
          const img = w.images.find((i) => i.id === w.canonicalImageId);
          return (
            <div
              key={w.id}
              className={`list-item ${w.id === selectedId ? 'active' : ''}`}
              style={{ paddingLeft: 6 + depth * 14 }}
              onClick={() => setSelectedId(w.id)}
            >
              {img ? <Thumb img={img} className="mini" /> : <div className="thumb mini thumb-empty">·</div>}
              <div>
                <div className="li-title">{w.name}</div>
                <div className="li-sub">
                  {worldKindLabel(w.kind)}
                  {w.variants.length > 0 && ` · ${t('world.variantCount', { count: w.variants.length })}`}
                </div>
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
  const { project, update, run, addCost, generate: generateOnServer } = useStore();
  const [idea, setIdea] = useState('');
  const [variantId, setVariantId] = useState<string | null>(null);
  const variant = w.variants.find((v) => v.id === variantId) ?? null;
  const visualKind = VISUAL_WORLD_KINDS.includes(w.kind);

  const mutate = (fn: (e: WorldEntry) => void) =>
    update((d) => {
      fn(d.world.find((x) => x.id === w.id)!);
    });
  const set = (patch: Partial<WorldEntry>) => mutate((e) => Object.assign(e, patch));
  const mutateVariant = (fn: (v: Variant) => void) =>
    mutate((e) => {
      const v = e.variants.find((x) => x.id === variantId);
      if (v) fn(v);
    });

  const draft = () =>
    run(t('world.draft.job', { name: w.name }), async () => {
      const { text, cost, via } = await llm(STORY_SYSTEM, worldDraftPrompt(project, w, idea), { temperature: 0.9 });
      addCost('text', cost, t('world.draft.cost', { name: w.name }), via);
      const r = parseJson<Partial<WorldEntry>>(text);
      set({ name: r.name || w.name, description: r.description ?? w.description, visual: r.visual ?? w.visual });
    });

  const generate = (count: number) =>
    run(t('world.image.job', { name: variant ? `${w.name} (${variant.name})` : w.name }), async () => {
      // The server generates, attaches the images and books the cost.
      await generateOnServer({ kind: 'world', worldId: w.id, variantId: variant?.id, numImages: count });
    });

  const addVariant = () => {
    const v = newVariant({ name: t('world.variants.defaultName', { n: w.variants.length + 1 }) });
    mutate((e) => void e.variants.push(v));
    setVariantId(v.id);
  };

  const remove = () => {
    if (!confirm(t('world.editor.confirmDelete', { name: w.name }))) return;
    update((d) => removeWorldEntry(d, w.id));
  };

  const parentOptions = project.world.filter((x) => x.id !== w.id && !createsCycle(project, w.id, x.id));
  const children = project.world.filter((x) => x.parentId === w.id);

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
          <Field label={t('world.fields.parent')} hint={t('world.fields.parentHint')}>
            <select value={w.parentId ?? ''} onChange={(e) => set({ parentId: e.target.value || null })}>
              <option value="">{t('world.fields.noParent')}</option>
              {parentOptions.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} ({worldKindLabel(x.kind)})
                </option>
              ))}
            </select>
          </Field>
          {children.length > 0 && <p className="hint">{t('world.fields.children', { names: children.map((x) => x.name).join(', ') })}</p>}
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
              <h3>{t('world.variants.title')}</h3>
              <p className="hint">{t('world.variants.hint')}</p>
              <VariantTabs variants={w.variants} activeId={variant?.id ?? null} onSelect={setVariantId} onAdd={addVariant} baseLabel={t('world.variants.base')} />
              {variant && (
                <VariantFields
                  v={variant}
                  withOutfit={false}
                  onChange={(patch) => mutateVariant((v) => Object.assign(v, patch))}
                  onRemove={() => {
                    if (!confirm(t('common.variants.confirmDelete', { name: variant.name }))) return;
                    update((d) => removeVariant(d, w.id, variant.id));
                    setVariantId(null);
                  }}
                  appearancePlaceholder={t('world.variants.appearancePlaceholder')}
                />
              )}
              <h3>{variant ? t('world.image.variantTitle', { name: variant.name }) : t('world.image.title')}</h3>
              {variant && !variant.images.length && <p className="hint">{t('world.variants.fromBase')}</p>}
              <ImageGallery
                images={variant ? variant.images : w.images}
                mainId={variant ? variant.canonicalImageId : w.canonicalImageId}
                onSelect={(id) => (variant ? mutateVariant((v) => void (v.canonicalImageId = id)) : set({ canonicalImageId: id }))}
                onRemove={(id) => (variant ? mutateVariant((v) => withoutImage(v, id)) : mutate((e) => withoutImage(e, id)))}
                onAdd={(imgs: ImageRef[]) =>
                  variant
                    ? mutateVariant((v) => {
                        v.images.unshift(...imgs);
                        v.canonicalImageId ??= imgs[0].id;
                      })
                    : mutate((e) => {
                        e.images.unshift(...imgs);
                        e.canonicalImageId ??= imgs[0].id;
                      })
                }
                onGenerate={generate}
                generateLabel={t('world.image.generate')}
                emptyText={t('world.image.empty')}
              />
            </>
          ) : (
            <Empty>{t('world.image.noImage')}</Empty>
          )}
        </div>
      </div>
    </div>
  );
}
