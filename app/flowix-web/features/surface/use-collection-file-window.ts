import { useEffect, useMemo, useRef, useState } from 'react';
import { useCollectionScrollRoot } from '@shared/ui/collection-scroll-context';

const OVERSCAN = 8;
const INITIAL_ROWS = 30;

/** Window a table whose vertical scroller belongs to the collection shell. */
export function useCollectionFileWindow(rows: readonly { item: { id: string } }[] | null) {
  const rowCount = rows?.length ?? 0;
  const scrollRoot = useCollectionScrollRoot();
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const [focusedRowId, setFocusedRowId] = useState<string | null>(null);
  const rowIndexes = useMemo(() => new Map(rows?.map(({ item }, index) => [item.id, index]) ?? []), [rows]);
  const [viewport, setViewport] = useState({ top: 0, height: 0, rowHeight: 40 });
  useEffect(() => {
    if (!scrollRoot) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const body = bodyRef.current;
      if (!body) return;
      const row = body.querySelector<HTMLTableRowElement>('[data-collection-file-row]');
      const measuredHeight = row?.getBoundingClientRect().height ?? 0;
      const fontSize = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const rowHeight = measuredHeight > 0 ? measuredHeight : fontSize * 2.5;
      const top = Math.max(0, scrollRoot.getBoundingClientRect().top - body.getBoundingClientRect().top);
      const height = scrollRoot.clientHeight;
      setViewport((current) => current.top === top && current.height === height && current.rowHeight === rowHeight
        ? current : { top, height, rowHeight });
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure); };
    scrollRoot.addEventListener('scroll', schedule, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
    observer?.observe(scrollRoot);
    if (bodyRef.current) observer?.observe(bodyRef.current);
    measure();
    return () => {
      scrollRoot.removeEventListener('scroll', schedule);
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [scrollRoot, rowCount]);
  const first = viewport.height > 0
    ? Math.min(rowCount, Math.max(0, Math.floor(viewport.top / viewport.rowHeight) - OVERSCAN)) : 0;
  const last = viewport.height > 0
    ? Math.min(rowCount, Math.ceil((viewport.top + viewport.height) / viewport.rowHeight) + OVERSCAN)
    : Math.min(rowCount, INITIAL_ROWS);
  const focusedIndex = focusedRowId === null ? undefined : rowIndexes.get(focusedRowId);
  const indices = Array.from({ length: last - first }, (_, offset) => first + offset);
  if (focusedIndex !== undefined && (focusedIndex < first || focusedIndex >= last)) {
    indices.push(focusedIndex);
    indices.sort((a, b) => a - b);
  }
  const visibleRows = indices.map((index, position) => ({
    index,
    gap: index - (position === 0 ? 0 : indices[position - 1] + 1),
  }));
  const trailingRows = rowCount - 1 - (indices.at(-1) ?? -1);
  return { bodyRef, visibleRows, trailingRows, rowHeight: viewport.rowHeight, setFocusedRowId };
}
