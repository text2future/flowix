import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import documentCardPlaceholder from '@/assets/placeholder-document-card.jpg';

export interface GalleryNotePreviewSource { path: string; notebook: string; modified: number }
const visibilityCallbacks = new Map<Element, (visible: boolean) => void>();
let visibilityObserver: IntersectionObserver | undefined;
const themeCallbacks = new Set<() => void>();
let themeObserver: MutationObserver | undefined;

function subscribeTheme(callback: () => void): () => void {
  themeCallbacks.add(callback);
  if (!themeObserver && typeof MutationObserver !== 'undefined') {
    themeObserver = new MutationObserver(() => { for (const listener of themeCallbacks) listener(); });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style'] });
  }
  return () => {
    themeCallbacks.delete(callback);
    if (!themeCallbacks.size) { themeObserver?.disconnect(); themeObserver = undefined; }
  };
}

function themeSnapshot(): string {
  return `${document.documentElement.dataset.theme ?? ''}:${document.documentElement.style.colorScheme}`;
}

function observePreviewVisibility(element: Element, callback: (visible: boolean) => void): () => void {
  if (typeof IntersectionObserver === 'undefined') { callback(true); return () => {}; }
  visibilityObserver ??= new IntersectionObserver((entries) => {
    for (const entry of entries) visibilityCallbacks.get(entry.target)?.(entry.isIntersecting);
  }, { rootMargin: '300px' });
  visibilityCallbacks.set(element, callback);
  visibilityObserver.observe(element);
  return () => {
    visibilityCallbacks.delete(element);
    visibilityObserver?.unobserve(element);
    if (!visibilityCallbacks.size) { visibilityObserver?.disconnect(); visibilityObserver = undefined; }
  };
}

export function GalleryCardImage({ sources, note }: { sources: string[]; note: GalleryNotePreviewSource | null }) {
  const theme = useSyncExternalStore(subscribeTheme, themeSnapshot, () => '');
  const container = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const [index, setIndex] = useState(0);
  const [preview, setPreview] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const sourceKey = sources.join('\0');
  const sourceCount = sources.length;
  const path = note?.path;
  const notebook = note?.notebook;
  const modified = note?.modified;

  useEffect(() => { setIndex(0); setPreview(null); setPreviewFailed(false); }, [sourceKey, path, notebook, modified, theme]);
  useEffect(() => {
    const element = container.current;
    if (!element) return;
    return observePreviewVisibility(element, (visible) => {
      setNear(visible);
      if (!visible) setPreviewFailed(false);
    });
  }, []);
  useEffect(() => {
    if (!near || index < sourceCount || !path || !notebook || modified === undefined || previewFailed) return;
    let active = true;
    let cancel: (() => void) | undefined;
    void import('./gallery-note-preview').then(({ requestGalleryNotePreview }) => {
      if (!active) return null;
      const task = requestGalleryNotePreview(path, notebook, modified);
      cancel = task.cancel;
      return task.promise;
    }).then((image) => { if (active) { setPreview(image); if (!image) setPreviewFailed(true); } })
      .catch(() => { if (active) setPreviewFailed(true); });
    return () => { active = false; cancel?.(); };
  }, [near, index, sourceCount, path, notebook, modified, previewFailed, theme]);

  const image = sources[index] ?? preview ?? documentCardPlaceholder;
  return <span ref={container} className="block h-full w-full overflow-hidden">
    <img src={image} alt="" loading="lazy" className={`h-full w-full object-cover ${image === documentCardPlaceholder ? 'opacity-50' : ''}`}
      onError={() => { if (index < sources.length) setIndex((current) => current + 1); else { setPreview(null); setPreviewFailed(true); } }} />
  </span>;
}
