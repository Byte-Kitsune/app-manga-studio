import { useState } from 'react';
import { useStore } from '../store';
import type { Character, ImageRef, Variant } from '../types';
import { newCharacter, newVariant } from '../types';
import { Empty, Field, TextArea, TextInput, Thumb } from '../ui';
import { llm, parseJson } from '../lib/llm';
import { characterDraftPrompt, STORY_SYSTEM } from '../lib/prompts';
import { removeCharacter, removeVariant } from '../lib/projectOps';
import { t } from '../i18n';
import { ImageGallery, StatusEditor, VariantFields, VariantTabs, withoutImage } from './shared';

export function CharactersView() {
  const { project, update } = useStore();
  const [selectedId, setSelectedId] = useState<string | null>(project.characters[0]?.id ?? null);
  const selected = project.characters.find((c) => c.id === selectedId) ?? null;

  const add = () => {
    const c = newCharacter({ name: t('characters.defaultName') });
    update((d) => {
      d.characters.push(c);
    });
    setSelectedId(c.id);
  };

  return (
    <div className="split">
      <aside className="list-pane">
        <div className="pane-head">
          <h2>{t('characters.title')}</h2>
          <button onClick={add}>{t('characters.add')}</button>
        </div>
        {project.characters.map((c) => {
          const sheet = c.sheets.find((s) => s.id === c.canonicalSheetId);
          return (
            <div key={c.id} className={`list-item ${c.id === selectedId ? 'active' : ''}`} onClick={() => setSelectedId(c.id)}>
              {sheet ? <Thumb img={sheet} className="mini" /> : <div className="thumb mini thumb-empty">?</div>}
              <div>
                <div className="li-title">{c.name || t('characters.unnamed')}</div>
                <div className="li-sub clamp">{c.role}</div>
                {c.variants.length > 0 && <div className="li-sub">{t('characters.variantCount', { count: c.variants.length })}</div>}
              </div>
            </div>
          );
        })}
        {!project.characters.length && <Empty>{t('characters.emptyList')}</Empty>}
      </aside>
      <section className="detail-pane">{selected ? <CharacterEditor key={selected.id} c={selected} /> : <Empty>{t('characters.noneSelected')}</Empty>}</section>
    </div>
  );
}

function CharacterEditor({ c }: { c: Character }) {
  const { project, update, run, addCost, generate: generateOnServer } = useStore();
  const [idea, setIdea] = useState('');
  const [refine, setRefine] = useState('');
  const [variantId, setVariantId] = useState<string | null>(null);
  const variant = c.variants.find((v) => v.id === variantId) ?? null;

  const mutate = (fn: (ch: Character) => void) =>
    update((d) => {
      fn(d.characters.find((x) => x.id === c.id)!);
    });
  const set = (patch: Partial<Character>) => mutate((ch) => Object.assign(ch, patch));
  const mutateVariant = (fn: (v: Variant) => void) =>
    mutate((ch) => {
      const v = ch.variants.find((x) => x.id === variantId);
      if (v) fn(v);
    });

  const canonical = variant ? variant.images.find((i) => i.id === variant.canonicalImageId) : c.sheets.find((s) => s.id === c.canonicalSheetId);
  const label = variant ? `${c.name} (${variant.name})` : c.name;

  const draft = () =>
    run(t('characters.draft.job', { name: c.name }), async () => {
      const { text, cost, via } = await llm(STORY_SYSTEM, characterDraftPrompt(project, c, idea), { temperature: 0.9 });
      addCost('text', cost, t('characters.draft.cost', { name: c.name }), via);
      const r = parseJson<Partial<Character>>(text);
      set({
        name: r.name || c.name,
        role: r.role ?? c.role,
        appearance: r.appearance ?? c.appearance,
        outfit: r.outfit ?? c.outfit,
        personality: r.personality ?? c.personality,
        backstory: r.backstory ?? c.backstory,
      });
    });

  const generate = (count: number) =>
    run(t('characters.sheet.job', { name: label }), async () => {
      if (!(variant?.appearance.trim() || c.appearance.trim())) throw new Error(t('characters.sheet.needAppearance'));
      // The server generates, attaches the sheets and books the cost.
      await generateOnServer({ kind: 'character', characterId: c.id, variantId: variant?.id, numImages: count });
    });

  const doRefine = () =>
    run(t('characters.refine.job', { name: label }), async () => {
      if (!canonical) throw new Error(t('characters.refine.noCanonical'));
      if (!refine.trim()) throw new Error(t('characters.refine.needInstruction'));
      await generateOnServer({ kind: 'character', characterId: c.id, variantId: variant?.id, numImages: 1, refineInstruction: refine });
      setRefine('');
    });

  const addVariant = () => {
    const v = newVariant({ name: t('characters.variants.defaultName', { n: c.variants.length + 1 }) });
    mutate((ch) => void ch.variants.push(v));
    setVariantId(v.id);
  };

  const remove = () => {
    if (!confirm(t('characters.editor.confirmDelete', { name: c.name }))) return;
    update((d) => removeCharacter(d, c.id));
  };

  return (
    <div className="editor">
      <div className="editor-head">
        <h2>{c.name || t('characters.editor.fallbackTitle')}</h2>
        <button className="danger ghost" onClick={remove}>
          {t('characters.editor.delete')}
        </button>
      </div>

      <div className="two-col">
        <div>
          <div className="row">
            <Field label={t('characters.fields.name')}>
              <TextInput value={c.name} onChange={(v) => set({ name: v })} />
            </Field>
            <Field label={t('characters.fields.role')}>
              <TextInput value={c.role} onChange={(v) => set({ role: v })} placeholder={t('characters.fields.rolePlaceholder')} />
            </Field>
          </div>
          <Field label={t('characters.fields.appearance')} hint={t('characters.fields.appearanceHint')}>
            <TextArea value={c.appearance} onChange={(v) => set({ appearance: v })} rows={4} placeholder={t('characters.fields.appearancePlaceholder')} />
          </Field>
          <Field label={t('characters.fields.outfit')}>
            <TextArea value={c.outfit} onChange={(v) => set({ outfit: v })} rows={2} />
          </Field>
          <Field label={t('characters.fields.personality')}>
            <TextArea value={c.personality} onChange={(v) => set({ personality: v })} rows={2} />
          </Field>
          <Field label={t('characters.fields.backstory')}>
            <TextArea value={c.backstory} onChange={(v) => set({ backstory: v })} rows={3} />
          </Field>
          <Field label={t('characters.fields.notes')} hint={t('characters.fields.notesHint')}>
            <TextArea value={c.notes} onChange={(v) => set({ notes: v })} rows={2} />
          </Field>
          <div className="ai-box">
            <Field label={t('characters.draft.label')} hint={t('characters.draft.hint')}>
              <TextArea value={idea} onChange={setIdea} rows={2} placeholder={t('characters.draft.placeholder')} />
            </Field>
            <button onClick={draft}>{t('characters.draft.button')}</button>
          </div>
          <StatusEditor
            project={project}
            characterId={c.id}
            statuses={c.statuses}
            onChange={(fn) => mutate((ch) => void (ch.statuses = fn(ch.statuses)))}
          />
        </div>

        <div>
          <h3>{t('characters.variants.title')}</h3>
          <p className="hint">{t('characters.variants.hint')}</p>
          <VariantTabs variants={c.variants} activeId={variant?.id ?? null} onSelect={setVariantId} onAdd={addVariant} baseLabel={t('characters.variants.base')} />
          {variant && (
            <VariantFields
              v={variant}
              withOutfit
              onChange={(patch) => mutateVariant((v) => Object.assign(v, patch))}
              onRemove={() => {
                if (!confirm(t('common.variants.confirmDelete', { name: variant.name }))) return;
                update((d) => removeVariant(d, c.id, variant.id));
                setVariantId(null);
              }}
              appearancePlaceholder={t('characters.variants.appearancePlaceholder')}
            />
          )}
          <h3>{variant ? t('characters.sheet.variantTitle', { name: variant.name }) : t('characters.sheet.title')}</h3>
          {variant && !variant.images.length && <p className="hint">{t('characters.variants.fromBase')}</p>}
          <ImageGallery
            images={variant ? variant.images : c.sheets}
            mainId={variant ? variant.canonicalImageId : c.canonicalSheetId}
            onSelect={(id) => (variant ? mutateVariant((v) => void (v.canonicalImageId = id)) : set({ canonicalSheetId: id }))}
            onRemove={(id) =>
              variant
                ? mutateVariant((v) => withoutImage(v, id))
                : mutate((ch) => {
                    ch.sheets = ch.sheets.filter((x) => x.id !== id);
                    if (ch.canonicalSheetId === id) ch.canonicalSheetId = ch.sheets[0]?.id;
                  })
            }
            onAdd={(imgs: ImageRef[]) =>
              variant
                ? mutateVariant((v) => {
                    v.images.unshift(...imgs);
                    v.canonicalImageId ??= imgs[0].id;
                  })
                : mutate((ch) => {
                    ch.sheets.unshift(...imgs);
                    ch.canonicalSheetId ??= imgs[0].id;
                  })
            }
            onGenerate={generate}
            generateLabel={t('characters.sheet.generate')}
            emptyText={variant ? t('characters.sheet.variantEmpty') : t('characters.sheet.empty')}
            versionsLabel={t('characters.sheet.versions', { count: (variant ? variant.images : c.sheets).length })}
          />
          {canonical && (
            <div className="ai-box">
              <Field label={t('characters.refine.label')} hint={t('characters.refine.hint')}>
                <TextArea value={refine} onChange={setRefine} rows={2} placeholder={t('characters.refine.placeholder')} />
              </Field>
              <button onClick={doRefine}>{t('characters.refine.button')}</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
