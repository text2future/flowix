import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { defaultRangeExtractor, useVirtualizer, type Range } from '@tanstack/react-virtual';

export interface CardListWindowItem {
  id: string;
  recordId?: string;
}

export interface CardListWindowInsertion<T> {
  /** Insert before this base-list index. The list length means append. */
  index: number;
  item: T;
}

const NO_INSERTIONS: readonly never[] = [];

/** A measured vertical card window for a lane-local or shared page scroll root. */
export function useTableCardListWindow<T extends CardListWindowItem>({ items, insertions = NO_INSERTIONS, pageScrollRoot, pageScroll, estimateSize = 56, overscan = 6, retainedRecordId }: {
  items: readonly T[];
  insertions?: readonly CardListWindowInsertion<T>[];
  pageScrollRoot: HTMLDivElement | null;
  pageScroll: boolean;
  estimateSize?: number;
  overscan?: number;
  retainedRecordId?: string | null;
}) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [laneScrollRoot, setLaneScrollRoot] = useState<HTMLDivElement | null>(null);
  const scrollRoot = pageScroll ? pageScrollRoot : laneScrollRoot;
  const [scrollMargin, setScrollMargin] = useState(0);
  const orderedInsertions = useMemo(() => insertions
    .map((insertion) => ({
      ...insertion,
      index: Math.max(0, Math.min(items.length, Math.floor(insertion.index))),
    }))
    .sort((left, right) => left.index - right.index), [insertions, items.length]);
  const itemCount = items.length + orderedInsertions.length;
  const itemAt = useCallback((virtualIndex: number): T | undefined => {
    let baseIndex = virtualIndex;
    for (let insertionIndex = 0; insertionIndex < orderedInsertions.length; insertionIndex += 1) {
      const insertion = orderedInsertions[insertionIndex];
      const insertionVirtualIndex = insertion.index + insertionIndex;
      if (virtualIndex === insertionVirtualIndex) return insertion.item;
      if (virtualIndex > insertionVirtualIndex) baseIndex -= 1;
    }
    return items[baseIndex];
  }, [items, orderedInsertions]);
  const getScrollElement = useCallback(() => scrollRoot, [scrollRoot]);
  const getItemKey = useCallback((index: number) => itemAt(index)?.id ?? index, [itemAt]);
  const retainedBaseIndex = useMemo(() => retainedRecordId
    ? items.findIndex((item) => item.recordId === retainedRecordId)
    : -1, [items, retainedRecordId]);
  const retainedIndex = useMemo(() => {
    if (retainedBaseIndex < 0) return -1;
    return retainedBaseIndex + orderedInsertions.filter((insertion) => insertion.index <= retainedBaseIndex).length;
  }, [orderedInsertions, retainedBaseIndex]);
  const rangeExtractor = useCallback((range: Range) => {
    const result = new Set(defaultRangeExtractor(range));
    if (retainedIndex >= 0) result.add(retainedIndex);
    return [...result].sort((a, b) => a - b);
  }, [retainedIndex]);
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLDivElement>({
    count: itemCount,
    getScrollElement,
    getItemKey,
    estimateSize: () => Math.max(1, estimateSize),
    rangeExtractor,
    overscan: Math.max(0, Math.floor(overscan)),
    scrollMargin,
    enabled: Boolean(scrollRoot),
  });
  const updateMargin = useCallback(() => {
    const content = contentRef.current;
    if (!scrollRoot || !content) return;
    const rootRect = scrollRoot.getBoundingClientRect();
    const contentRect = content.getBoundingClientRect();
    if (rootRect.height <= 0) return;
    const next = contentRect.top - rootRect.top - scrollRoot.clientTop + scrollRoot.scrollTop;
    setScrollMargin((previous) => Math.abs(previous - next) < 0.5 ? previous : next);
  }, [scrollRoot]);

  useLayoutEffect(() => {
    if (!scrollRoot) return;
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
  }, [scrollRoot, updateMargin]);

  const virtualItems = virtualizer.getVirtualItems();
  const measuredTotalHeight = virtualizer.getTotalSize() - scrollMargin;
  const totalHeight = measuredTotalHeight > 0 || itemCount === 0
    ? Math.max(0, measuredTotalHeight)
    : itemCount * Math.max(1, estimateSize);
  const itemsToRender = useMemo(() => {
    if (virtualItems.length) return virtualItems;
    const indices = Array.from({ length: Math.min(itemCount, 12) }, (_, index) => index);
    if (retainedIndex >= indices.length) indices.push(retainedIndex);
    return indices.map((index) => ({
      index,
      key: itemAt(index)?.id ?? index,
      start: scrollMargin + index * estimateSize,
      end: scrollMargin + (index + 1) * estimateSize,
      size: estimateSize,
      lane: 0,
    }));
  }, [estimateSize, itemAt, itemCount, retainedIndex, scrollMargin, virtualItems]);

  return {
    setLaneScrollRoot,
    contentRef,
    items: itemsToRender,
    itemAt,
    count: itemCount,
    retainedIndex,
    measureElement: virtualizer.measureElement,
    scrollMargin,
    totalHeight,
  };
}
