import { useEffect, useState, type RefObject } from 'react';
import type { Page } from '../types';
import { loadPageImages, type PageImages } from '../lib/render';

/** Pause before images that still failed after the quick retries are requested again. */
const RELOAD_MS = 5000;

const pageImageKey = (page: Page) => page.panels.map((p) => p.selectedImageId ?? p.sketch?.id ?? '-').join(',');

/** The panel images of a page, one after the other as they arrive. Failed ones are requested again as long as the page is shown. */
export function usePageImages(page: Page, enabled = true): PageImages {
  const [images, setImages] = useState<PageImages>(new Map());
  const key = pageImageKey(page);
  useEffect(() => {
    if (!enabled) return setImages(new Map());
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      const all = await loadPageImages(page, (m) => alive && setImages(m));
      if (alive && [...all.values()].includes(null)) timer = setTimeout(load, RELOAD_MS);
    };
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key, enabled]);
  return images;
}

/**
 * 2D context in main memory. On the graphics card the browser may drop the content of a canvas at any time
 * (full video memory, driver reset – both happen while a local image model is running) and it stays white.
 */
export const pageContext = (canvas: HTMLCanvasElement | null) => canvas?.getContext('2d', { willReadFrequently: true }) ?? null;

/** Draws again when the browser had to throw the canvas content away, or when the tab comes back to the front. */
export function useRedraw(canvas: RefObject<HTMLCanvasElement | null>, draw: () => void, mounted = true): void {
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const onVisible = () => document.visibilityState === 'visible' && draw();
    el.addEventListener('contextrestored', draw);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      el.removeEventListener('contextrestored', draw);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [draw, mounted]);
}
