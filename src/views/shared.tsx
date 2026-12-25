/** Building blocks shared by the character, world and story views. */
import { useEffect, useRef, useState } from 'react';
import { useStore } from '../store';
import type { Dialogue, ImageRef, Project, StatusField, StatusSnapshot, Variant } from '../types';
import { uid } from '../types';
import { Empty, Field, Lightbox, NumSelect, TextArea, TextInput, Thumb } from '../ui';
import { estimateImageCost } from '../lib/cost';
import { uploadImage } from '../lib/api';
import { ensureFonts, renderSystemWindow } from '../lib/render';
import { t } from '../i18n';

// ---------------------------------------------------------------- image gallery

export interface GalleryProps {
  images: ImageRef[];
  mainId?: string;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onAdd?: (imgs: ImageRef[]) => void;
  /** Shows the generate button with an image count and cost estimate. */
  onGenerate?: (count: number) => void;
  generateLabel?: string;
  emptyText: string;
  /** Text for the main image marker in the version list. */
  versionsLabel?: string;
}

export function ImageGallery({ images, mainId, onSelect, onRemove, onAdd, onGenerate, generateLabel, emptyText, versionsLabel }: GalleryProps) {
  const { settings } = useStore();
  const [count, setCount] = useState(1);
  const [lightbox, setLightbox] = useState<ImageRef | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const main = images.find((i) => i.id === mainId);

  const upload = async (files: FileList | null) => {
    if (!files?.length || !onAdd) return;
    const imgs: ImageRef[] = [];
    for (const f of Array.from(files)) imgs.push(await uploadImage(f, t('common.gallery.uploaded', { file: f.name })));
    onAdd(imgs);
  };

  return (
    <div className="gallery">
      {main ? <Thumb img={main} className="hero" full onClick={() => setLightbox(main)} /> : !images.length && <Empty>{emptyText}</Empty>}
      <div className="toolbar">
        {onGenerate && (
          <>
            <button className="primary" onClick={() => onGenerate(count)}>
              {generateLabel ?? t('common.gallery.generate')}
            </button>
            <NumSelect value={count} onChange={setCount} options={[1, 2, 3, 4]} />
            <span className="cost">≈ ${estimateImageCost(settings, count).toFixed(2)}</span>
          </>
        )}
        {onAdd && (
          <>
            <button className="ghost" onClick={() => fileRef.current?.click()}>
              {t('common.gallery.upload')}
            </button>
            <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => upload(e.target.files)} />
          </>
        )}
      </div>
      {images.length > 0 && (
        <>
          <h4>{versionsLabel ?? t('common.gallery.versions', { count: images.length })}</h4>
          <div className="thumb-grid">
            {images.map((img) => (
              <div key={img.id} className="thumb-wrap">
                <Thumb img={img} selected={img.id === mainId} onClick={() => onSelect(img.id)} badge={img.id === mainId ? '★' : undefined} />
                <div className="thumb-actions">
                  <button className="ghost tiny" onClick={() => setLightbox(img)}>
                    {t('common.gallery.enlarge')}
                  </button>
                  <button className="ghost tiny" title={t('common.gallery.remove')} onClick={() => onRemove(img.id)}>
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
      <Lightbox img={lightbox} onClose={() => setLightbox(null)} />
    </div>
  );
}

/** Removes an image from a list and keeps the main ID valid. */
export function withoutImage<T extends { images: ImageRef[]; canonicalImageId?: string }>(o: T, id: string) {
  o.images = o.images.filter((x) => x.id !== id);
  if (o.canonicalImageId === id) o.canonicalImageId = o.images[0]?.id;
}

// ---------------------------------------------------------------- variants

/** Tabs: base look + variants + "add". `activeId` null = base. */
export function VariantTabs({
  variants,
  activeId,
  onSelect,
  onAdd,
  baseLabel,
}: {
  variants: Variant[];
  activeId: string | null;
  onSelect: (id: string | null) => void;
  onAdd: () => void;
  baseLabel: string;
}) {
  return (
    <div className="variant-tabs">
      <button className={`vtab ${activeId === null ? 'on' : ''}`} onClick={() => onSelect(null)}>
        {baseLabel}
      </button>
      {variants.map((v) => (
        <button key={v.id} className={`vtab ${activeId === v.id ? 'on' : ''}`} onClick={() => onSelect(v.id)}>
          {v.name || t('common.variants.unnamed')}
        </button>
      ))}
      <button className="vtab add" onClick={onAdd} title={t('common.variants.addTitle')}>
        {t('common.variants.add')}
      </button>
    </div>
  );
}

export function VariantFields({
  v,
  withOutfit,
  onChange,
  onRemove,
  appearancePlaceholder,
}: {
  v: Variant;
  withOutfit: boolean;
  onChange: (patch: Partial<Variant>) => void;
  onRemove: () => void;
  appearancePlaceholder?: string;
}) {
  return (
    <div className="variant-fields">
      <div className="row">
        <Field label={t('common.variants.name')}>
          <TextInput value={v.name} onChange={(name) => onChange({ name })} placeholder={t('common.variants.namePlaceholder')} />
        </Field>
        <button className="danger ghost grow-0" onClick={onRemove}>
          {t('common.variants.delete')}
        </button>
      </div>
      <Field label={t('common.variants.appearance')} hint={t('common.variants.appearanceHint')}>
        <TextArea value={v.appearance} onChange={(appearance) => onChange({ appearance })} rows={3} placeholder={appearancePlaceholder} />
      </Field>
      {withOutfit && (
        <Field label={t('common.variants.outfit')} hint={t('common.variants.outfitHint')}>
          <TextArea value={v.outfit} onChange={(outfit) => onChange({ outfit })} rows={2} />
        </Field>
      )}
      <Field label={t('common.variants.notes')}>
        <TextArea value={v.notes} onChange={(notes) => onChange({ notes })} rows={2} />
      </Field>
    </div>
  );
}

// ---------------------------------------------------------------- status

/** Live preview of a system window, drawn with the same code as the page. */
export function SystemWindowPreview({ project, dialogue, width = 420 }: { project: Project; dialogue: Dialogue; width?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    void ensureFonts().then(() => {
      const canvas = ref.current;
      if (!alive || !canvas) return;
      const h = renderSystemWindow(canvas, project, dialogue, width * 1.25);
      canvas.style.height = `${(h / (width * 1.25)) * width}px`;
    });
    return () => {
      alive = false;
    };
  }, [project, dialogue, width]);
  return <canvas ref={ref} className="system-preview" style={{ width }} />;
}

export function newStatusField(partial: Partial<StatusField> = {}): StatusField {
  return { id: uid(), group: '', label: '', value: '', hidden: false, ...partial };
}

export function StatusEditor({
  project,
  characterId,
  statuses,
  onChange,
}: {
  project: Project;
  characterId: string;
  statuses: StatusSnapshot[];
  onChange: (fn: (list: StatusSnapshot[]) => StatusSnapshot[]) => void;
}) {
  const [activeId, setActiveId] = useState<string | null>(statuses[statuses.length - 1]?.id ?? null);
  const [full, setFull] = useState(true);
  const s = statuses.find((x) => x.id === activeId) ?? null;

  const add = () => {
    // A new snapshot starts as a copy of the latest one: usually only a few values change.
    const last = statuses[statuses.length - 1];
    const snap: StatusSnapshot = {
      id: uid(),
      label: t('common.status.newLabel'),
      fields: last ? last.fields.map((f) => ({ ...f, id: uid() })) : [],
    };
    onChange((list) => [...list, snap]);
    setActiveId(snap.id);
  };
  const patch = (fn: (s: StatusSnapshot) => StatusSnapshot) => onChange((list) => list.map((x) => (x.id === activeId ? fn(x) : x)));
  const setField = (id: string, p: Partial<StatusField>) => patch((x) => ({ ...x, fields: x.fields.map((f) => (f.id === id ? { ...f, ...p } : f)) }));
  const moveField = (i: number, dir: -1 | 1) =>
    patch((x) => {
      const fields = [...x.fields];
      const j = i + dir;
      if (j < 0 || j >= fields.length) return x;
      [fields[i], fields[j]] = [fields[j], fields[i]];
      return { ...x, fields };
    });

  return (
    <div className="status-editor">
      <div className="pane-head">
        <h3>{t('common.status.title')}</h3>
        <button onClick={add}>{statuses.length ? t('common.status.addCopy') : t('common.status.add')}</button>
      </div>
      <p className="hint">{t('common.status.hint')}</p>
      {statuses.length > 0 && (
        <div className="variant-tabs">
          {statuses.map((x) => (
            <button key={x.id} className={`vtab ${x.id === activeId ? 'on' : ''}`} onClick={() => setActiveId(x.id)}>
              {x.label || '…'}
            </button>
          ))}
        </div>
      )}
      {s && (
        <>
          <div className="row">
            <Field label={t('common.status.label')} hint={t('common.status.labelHint')}>
              <TextInput value={s.label} onChange={(label) => patch((x) => ({ ...x, label }))} />
            </Field>
            <button
              className="danger ghost grow-0"
              onClick={() => {
                if (!confirm(t('common.status.confirmDelete', { label: s.label }))) return;
                onChange((list) => list.filter((x) => x.id !== s.id));
                setActiveId(statuses.find((x) => x.id !== s.id)?.id ?? null);
              }}
            >
              {t('common.status.delete')}
            </button>
          </div>
          <table className="status-table">
            <thead>
              <tr>
                <th>{t('common.status.group')}</th>
                <th>{t('common.status.field')}</th>
                <th>{t('common.status.value')}</th>
                <th title={t('common.status.hiddenTitle')}>{t('common.status.hidden')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {s.fields.map((f, i) => (
                <tr key={f.id}>
                  <td>
                    <input value={f.group} onChange={(e) => setField(f.id, { group: e.target.value })} placeholder="Levels" />
                  </td>
                  <td>
                    <input value={f.label} onChange={(e) => setField(f.id, { label: e.target.value })} placeholder="Combat" />
                  </td>
                  <td>
                    <input value={f.value} onChange={(e) => setField(f.id, { value: e.target.value })} placeholder="Lv. 2" />
                  </td>
                  <td className="center">
                    <input type="checkbox" checked={f.hidden} onChange={(e) => setField(f.id, { hidden: e.target.checked })} />
                  </td>
                  <td className="nowrap">
                    <button className="ghost tiny" onClick={() => moveField(i, -1)}>
                      ↑
                    </button>
                    <button className="ghost tiny" onClick={() => moveField(i, 1)}>
                      ↓
                    </button>
                    <button className="ghost tiny" onClick={() => patch((x) => ({ ...x, fields: x.fields.filter((y) => y.id !== f.id) }))}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="toolbar">
            <button
              className="ghost"
              onClick={() => patch((x) => ({ ...x, fields: [...x.fields, newStatusField({ group: x.fields[x.fields.length - 1]?.group ?? '' })] }))}
            >
              {t('common.status.addField')}
            </button>
            <span className="spacer" />
            <label className="check">
              <input type="checkbox" checked={full} onChange={(e) => setFull(e.target.checked)} />
              {t('common.status.previewFull')}
            </label>
          </div>
          <SystemWindowPreview
            project={project}
            dialogue={{ id: 'preview', speakerId: null, kind: 'system', text: '', system: { title: 'STATUS', status: { characterId, snapshotId: s.id, full } } }}
          />
        </>
      )}
    </div>
  );
}
