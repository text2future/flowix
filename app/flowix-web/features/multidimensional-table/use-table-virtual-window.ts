import { useCallback, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';

export type TableVirtualSegment =
  | { type: 'row'; index: number; id: string }
  | { type: 'spacer'; key: string; size: number };

const NO_RETAINED_IDS: readonly string[] = [];

/** Build table-compatible spacer rows, including gaps between retained rows. */
export function tableVirtualSegments(items: readonly { index: number; key: string | number | bigint; start: number; end: number }[], totalSize: number, margin: number): TableVirtualSegment[] {
  let cursor = 0;
  const result: TableVirtualSegment[] = [];
  for (const item of items) {
    const start = Math.max(cursor, item.start - margin);
    // Keep the leading spacer mounted as the first visible index changes.
    // Removing it can shrink the native scroll range during a WebKit commit.
    if (start > cursor) result.push({ type: 'spacer', key: result.length ? `before-${item.index}` : 'before', size: start - cursor });
    result.push({ type: 'row', index: item.index, id: String(item.key) });
    cursor = Math.max(start, item.end - margin);
  }
  if (totalSize > cursor) result.push({ type: 'spacer', key: 'after', size: totalSize - cursor });
  return result;
}

/** Window state only; the owner must retain interactive rows and supply a real scroll root. */
export function useTableVirtualWindow({ ids, scrollRoot, bodyRef, enabled, retainedIds = NO_RETAINED_IDS, estimateSize = 40, overscan = 10 }: {
  ids: readonly string[];
  scrollRoot: HTMLDivElement | null;
  bodyRef: RefObject<HTMLTableSectionElement | null>;
  enabled: boolean;
  retainedIds?: readonly string[];
  estimateSize?: number;
  overscan?: number;
}) {
  const [scrollMargin, setScrollMargin] = useState(0);
  const indices = useMemo(() => new Map(ids.map((id, index) => [id, index])), [ids]);
  const getScrollElement = useCallback(() => scrollRoot, [scrollRoot]);
  const getItemKey = useCallback((index: number) => ids[index] ?? index, [ids]);
  const extractRange = useCallback((range: Range) => {
    const result = new Set(defaultRangeExtractor(range));
    for (const id of retainedIds) {
      const index = indices.get(id);
      if (index !== undefined) result.add(index);
    }
    return [...result].sort((a, b) => a - b);
  }, [indices, retainedIds]);
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLTableRowElement>({
    count: ids.length,
    getScrollElement,
    getItemKey,
    estimateSize: () => Math.max(1, estimateSize),
    rangeExtractor: extractRange,
    overscan: Math.max(0, Math.floor(overscan)),
    scrollMargin,
    enabled,
  });
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, instance) => {
    const viewport = instance.scrollElement;
    if (!viewport) return false;
    const observedOffset = (instance.scrollOffset ?? 0) + instance.scrollAdjustments;
    // A browser can measure old rows before it delivers the native scroll event.
    // A compensation based on the previous offset would undo the new scroll.
    if (Math.abs(viewport.scrollTop - observedOffset) > 1) return false;
    if (!instance.itemSizeCache.has(item.key)) return item.start < observedOffset;
    return item.end <= observedOffset && instance.scrollDirection !== 'backward';
  };
  const updateMargin = useCallback(() => {
    const body = bodyRef.current;
    if (!scrollRoot || !body) return;
    const rootRect = scrollRoot.getBoundingClientRect();
    const bodyRect = body.getBoundingClientRect();
    if (rootRect.height <= 0 || bodyRect.height <= 0) return;
    const next = bodyRect.top - rootRect.top - scrollRoot.clientTop + scrollRoot.scrollTop;
    setScrollMargin((previous) => Math.abs(previous - next) < 0.5 ? previous : next);
  }, [bodyRef, scrollRoot]);
  useLayoutEffect(() => {
    if (!enabled || !scrollRoot) return;
    const previousAnchor = scrollRoot.style.overflowAnchor;
    scrollRoot.style.overflowAnchor = 'none';
    updateMargin();
    let frame: number | null = null;
    const scheduleMarginUpdate = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        updateMargin();
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(scheduleMarginUpdate);
    observer?.observe(scrollRoot);
    if (bodyRef.current) observer?.observe(bodyRef.current);
    // Collection banners and headings sit above the table. Their height may
    // change without resizing the body or the scroll viewport.
    if (scrollRoot.firstElementChild) observer?.observe(scrollRoot.firstElementChild);
    scrollRoot.addEventListener('scroll', scheduleMarginUpdate, { passive: true });
    window.addEventListener('resize', scheduleMarginUpdate);
    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
      scrollRoot.style.overflowAnchor = previousAnchor;
      observer?.disconnect();
      scrollRoot.removeEventListener('scroll', scheduleMarginUpdate);
      window.removeEventListener('resize', scheduleMarginUpdate);
    };
  }, [bodyRef, enabled, scrollRoot, updateMargin]);
  const scrollToRecord = useCallback((id: string) => {
    const index = indices.get(id);
    if (index === undefined || !enabled || !scrollRoot) return false;
    virtualizer.scrollToIndex(index, { align: 'auto' });
    return true;
  }, [enabled, indices, scrollRoot, virtualizer]);
  const remeasure = useCallback(() => {
    if (!enabled || !scrollRoot) return;
    const anchor = virtualizer.getVirtualItemForOffset(scrollRoot.scrollTop);
    const id = anchor ? String(anchor.key) : null;
    const offset = anchor ? scrollRoot.scrollTop - anchor.start : 0;
    virtualizer.measure();
    const index = id === null ? undefined : indices.get(id);
    if (index === undefined) return;
    const target = virtualizer.getOffsetForIndex(index, 'start');
    if (target) virtualizer.scrollToOffset(Math.max(0, target[0] + offset));
  }, [enabled, indices, scrollRoot, virtualizer]);
  const virtualItems = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();
  const anchorRef = useRef<{ ids: readonly string[]; id: string; offset: number } | null>(null);
  useLayoutEffect(() => {
    if (!enabled || !scrollRoot || !virtualItems.length) {
      if (!enabled) anchorRef.current = null;
      return;
    }
    const previous = anchorRef.current;
    if (previous && previous.ids !== ids
      && (previous.ids.length !== ids.length || previous.ids.some((id, index) => id !== ids[index]))) {
      const index = indices.get(previous.id);
      if (index === undefined) {
        // A collapsed group removes its visible rows; retain the nearest
        // surviving predecessor (normally its heading) instead of jumping home.
        const oldIndex = previous.ids.indexOf(previous.id);
        let fallback: number | undefined;
        for (let i = oldIndex - 1; i >= 0 && fallback === undefined; i--) fallback = indices.get(previous.ids[i]);
        const target = fallback === undefined ? undefined : virtualizer.getOffsetForIndex(fallback, 'start');
        virtualizer.scrollToOffset(target ? Math.max(0, target[0]) : 0);
      } else {
        const target = virtualizer.getOffsetForIndex(index, 'start');
        if (target) virtualizer.scrollToOffset(Math.max(0, target[0] + previous.offset));
      }
    }
    const first = virtualizer.getVirtualItemForOffset(scrollRoot.scrollTop);
    if (first) anchorRef.current = { ids, id: String(first.key), offset: scrollRoot.scrollTop - first.start };
  }, [enabled, ids, indices, scrollRoot, virtualItems, virtualizer]);
  // A hidden or not-yet-attached root has no measured viewport. Keep a small,
  // bounded initial window instead of temporarily painting an empty table.
  const { segments, effectiveTotal } = useMemo(() => {
    const size = Math.max(1, estimateSize);
    let items = virtualItems;
    if (enabled && !items.length) {
      const fallbackIndices = new Set(Array.from({ length: Math.min(ids.length, 16) }, (_, index) => index));
      for (const id of retainedIds) {
        const index = indices.get(id);
        if (index !== undefined) fallbackIndices.add(index);
      }
      items = [...fallbackIndices].sort((a, b) => a - b).map((index) => ({
        index, key: ids[index], start: scrollMargin + index * size, end: scrollMargin + (index + 1) * size,
        size, lane: 0,
      }));
    }
    const effectiveTotal = virtualItems.length ? totalSize : Math.max(totalSize, ids.length * size);
    return { segments: tableVirtualSegments(items, effectiveTotal, scrollMargin), effectiveTotal };
  }, [enabled, estimateSize, ids, indices, retainedIds, scrollMargin, totalSize, virtualItems]);
  return {
    segments,
    totalSize: effectiveTotal,
    measureElement: virtualizer.measureElement,
    remeasure,
    scrollToRecord,
    refreshOffset: updateMargin,
  };
}
