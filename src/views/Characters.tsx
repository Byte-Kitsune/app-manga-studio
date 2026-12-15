import { useRef, useState } from 'react';
import { useStore } from '../store';
import type { Character, ImageRef } from '../types';
import { uid } from '../types';
import { Empty, Field, Lightbox, NumSelect, TextArea, TextInput, Thumb } from '../ui';
import { estimateImageCost } from '../lib/cost';
import { uploadImage } from '../lib/api';
import { llm, parseJson } from '../lib/llm';
import { characterDraftPrompt, STORY_SYSTEM } from '../lib/prompts';
import { t } from '../i18n';

export function newCharacter(): Character {
  return { id: uid(), name: '', role: '', appearance: '', outfit: '', personality: '', backstory: '', notes: '', sheets: [] };
}

export function CharactersView() {
  const { project, update } = useStore();
  const [selectedId, setSelectedId] = useState<string | null>(project.characters[0]?.id ?? null);
  const selected = project.characters.find((c) => c.id === selectedId) ?? null;

  const add = () => {
    const c = newCharacter();
    c.name = t('characters.defaultName');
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
                <div className="li-sub">{c.role}</div>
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
  const { project, update, run, settings, addCost, generate: generateOnServer } = useStore();
  const [idea, setIdea] = useState('');
  const [refine, setRefine] = useState('');
  const [variants, setVariants] = useState(2);
  const [lightbox, setLightbox] = useState<ImageRef | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const set = (patch: Partial<Character>) =>
    update((d) => {
      Object.assign(d.characters.find((x) => x.id === c.id)!, patch);
    });

  const canonical = c.sheets.find((s) => s.id === c.canonicalSheetId);

  const addSheets = (imgs: ImageRef[]) =>
    update((d) => {
      const ch = d.characters.find((x) => x.id === c.id)!;
      ch.sheets.unshift(...imgs);
      if (!ch.canonicalSheetId) ch.canonicalSheetId = imgs[0].id;
    });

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

  const generate = () =>
    run(t('characters.sheet.job', { name: c.name }), async () => {
      if (!c.appearance.trim()) throw new Error(t('characters.sheet.needAppearance'));
      // The server generates, attaches the sheets and books the cost.
      await generateOnServer({ kind: 'character', characterId: c.id, numImages: variants });
    });

  const doRefine = () =>
    run(t('characters.refine.job', { name: c.name }), async () => {
      if (!canonical) throw new Error(t('characters.refine.noCanonical'));
      if (!refine.trim()) throw new Error(t('characters.refine.needInstruction'));
      await generateOnServer({ kind: 'character', characterId: c.id, numImages: variants, refineInstruction: refine });
      setRefine('');
    });

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    const imgs: ImageRef[] = [];
    for (const f of Array.from(files)) imgs.push(await uploadImage(f, t('characters.notes.uploaded', { file: f.name })));
    addSheets(imgs);
  };

  const remove = () => {
    if (!confirm(t('characters.editor.confirmDelete', { name: c.name }))) return;
    update((d) => {
      d.characters = d.characters.filter((x) => x.id !== c.id);
      d.chapters.forEach((ch) =>
        ch.pages.forEach((pg) =>
          pg.panels.forEach((pn) => {
            pn.characterIds = pn.characterIds.filter((id) => id !== c.id);
            pn.dialogue.forEach((dl) => {
              if (dl.speakerId === c.id) dl.speakerId = null;
            });
          }),
        ),
      );
    });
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
        </div>

        <div>
          <h3>{t('characters.sheet.title')}</h3>
          {canonical ? (
            <Thumb img={canonical} className="hero" onClick={() => setLightbox(canonical)} />
          ) : (
            <Empty>{t('characters.sheet.empty')}</Empty>
          )}
          <div className="toolbar">
            <button className="primary" onClick={generate}>
              {t('characters.sheet.generate')}
            </button>
            <NumSelect value={variants} onChange={setVariants} options={[1, 2, 3, 4]} />
            <span className="cost">≈ ${estimateImageCost(settings, variants).toFixed(2)}</span>
            <button className="ghost" onClick={() => fileRef.current?.click()}>
              {t('characters.sheet.upload')}
            </button>
            <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => upload(e.target.files)} />
          </div>
          {canonical && (
            <div className="ai-box">
              <Field label={t('characters.refine.label')} hint={t('characters.refine.hint')}>
                <TextArea value={refine} onChange={setRefine} rows={2} placeholder={t('characters.refine.placeholder')} />
              </Field>
              <button onClick={doRefine}>{t('characters.refine.button')}</button>
            </div>
          )}
          {c.sheets.length > 0 && (
            <>
              <h4>{t('characters.sheet.versions', { count: c.sheets.length })}</h4>
              <div className="thumb-grid">
                {c.sheets.map((s) => (
                  <div key={s.id} className="thumb-wrap">
                    <Thumb
                      img={s}
                      selected={s.id === c.canonicalSheetId}
                      onClick={() => set({ canonicalSheetId: s.id })}
                      badge={s.id === c.canonicalSheetId ? '★' : undefined}
                    />
                    <div className="thumb-actions">
                      <button className="ghost tiny" onClick={() => setLightbox(s)}>
                        {t('characters.sheet.enlarge')}
                      </button>
                      <button
                        className="ghost tiny"
                        title={t('characters.sheet.remove')}
                        onClick={() =>
                          update((d) => {
                            const ch = d.characters.find((x) => x.id === c.id)!;
                            ch.sheets = ch.sheets.filter((x) => x.id !== s.id);
                            if (ch.canonicalSheetId === s.id) ch.canonicalSheetId = ch.sheets[0]?.id;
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
          )}
        </div>
      </div>
      <Lightbox img={lightbox} onClose={() => setLightbox(null)} />
    </div>
  );
}
