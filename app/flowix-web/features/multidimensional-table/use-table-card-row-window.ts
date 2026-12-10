import { useCallback, useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

export interface CardWindowRow {
  index: number;
  start: number;
}

/** Fixed-height responsive card rows positioned against the actual scrolling root. */
export function useTableCardRowWindow({ count, rowSize, scrollRoot, contentRef, enabled, overscan = 3 }: {
  count: number;
  rowSize: number;
  scrollRoot: HTMLDivElement | null;
  contentRef: RefObject<HTMLDivElement | null>;
  enabled: boolean;
  overscan?: number;
}) {
  const [scrollMargin, setScrollMargin] = useState(0);
  const getScrollElement = useCallback(() => scrollRoot, [scrollRoot]);
  const getItemKey = useCallback((index: number) => index, []);
  const estimateSize = useCallback(() => Math.max(1, rowSize), [rowSize]);
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count,
    getScrollElement,
    getItemKey,
    estimateSize,
    overscan: Math.max(0, Math.floor(overscan)),
    scrollMargin,
    enabled,
  });
  const updateMargin = useCallback(() => {
    const content = contentRef.current;
    if (!scrollRoot || !content) return;
    const rootRect = scrollRoot.getBoundingClientRect();
    const contentRect = content.getBoundingClientRect();
    if (rootRect.height <= 0) return;
    const next = contentRect.top - rootRect.top - scrollRoot.clientTop + scrollRoot.scrollTop;
    setScrollMargin((previous) => Math.abs(previous - next) < 0.5 ? previous : next);
  }, [contentRef, scrollRoot]);

  useLayoutEffect(() => {
    if (!enabled || !scrollRoot) return;
    updateMargin();
    let frame: number | null = null;
    const scheduleUpdate = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        updateMargin();
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleUpdate);
    observer?.observe(scrollRoot);
    if (contentRef.current) observer?.observe(contentRef.current);
    if (scrollRoot.firstElementChild) observer?.observe(scrollRoot.firstElementChild);
    scrollRoot.addEventListener('scroll', scheduleUpdate, { passive: true });
    window.addEventListener('resize', scheduleUpdate);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      observer?.disconnect();
      scrollRoot.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, [contentRef, enabled, scrollRoot, updateMargin]);

  const virtualItems = virtualizer.getVirtualItems();
  const rows = useMemo<CardWindowRow[]>(() => {
    if (!enabled) return Array.from({ length: count }, (_, index) => ({ index, start: index * rowSize }));
    if (virtualItems.length) return virtualItems.map((item) => ({ index: item.index, start: item.start - scrollMargin }));
    // A not-yet-measured or hidden root should paint a small initial window,
    // never every card in a large gallery.
    return Array.from({ length: Math.min(count, 12) }, (_, index) => ({ index, start: index * rowSize }));
  }, [count, enabled, rowSize, scrollMargin, virtualItems]);

  return { rows, totalHeight: Math.max(0, count * rowSize), scrollMargin };
}
