import { useEffect, useState, type ReactNode } from 'react';
import type { ImageRef } from './types';
import { imageUrl } from './lib/api';

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">
        {label}
        {hint && <span className="hint"> – {hint}</span>}
      </span>
      {children}
    </label>
  );
}

export function TextInput({
  value,
  onChange,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  return <input type="text" value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}

export function TextArea({
  value,
  onChange,
  rows = 3,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  rows?: number;
  placeholder?: string;
}) {
  return <textarea value={value} rows={rows} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}

export function Thumb({
  img,
  selected,
  onClick,
  className = '',
  badge,
}: {
  img: ImageRef;
  selected?: boolean;
  onClick?: () => void;
  className?: string;
  badge?: ReactNode;
}) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    let alive = true;
    imageUrl(img).then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [img.id]);
  return (
    <div className={`thumb ${selected ? 'selected' : ''} ${className}`} onClick={onClick} title={img.note || img.prompt}>
      {src ? <img src={src} alt="" /> : <div className="thumb-empty">…</div>}
      {badge && <span className="thumb-badge">{badge}</span>}
    </div>
  );
}

export function Lightbox({ img, onClose }: { img: ImageRef | null; onClose: () => void }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    if (img) imageUrl(img).then(setSrc);
  }, [img?.id]);
  if (!img) return null;
  return (
    <div className="lightbox" onClick={onClose}>
      {src && <img src={src} alt="" />}
      <div className="lightbox-meta">{img.note}</div>
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function NumSelect({
  value,
  onChange,
  options,
}: {
  value: number;
  onChange: (n: number) => void;
  options: number[];
}) {
  return (
    <select value={value} onChange={(e) => onChange(Number(e.target.value))} className="small">
      {options.map((o) => (
        <option key={o} value={o}>
          {o}×
        </option>
      ))}
    </select>
  );
}
