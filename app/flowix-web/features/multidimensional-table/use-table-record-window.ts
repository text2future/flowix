import { useCallback, useEffect, useMemo, useState } from 'react';
import type { TableRecord, TableViewType } from './model';
import { tableVisibleRecords } from './table-visible-records';

const NO_PREVIEW_IDS: readonly string[] = [];

/** Owns the visible table window and temporary rows created outside that window. */

export function useTableRecordWindow({ records, datasetRecords, previewIds = NO_PREVIEW_IDS, pageSize, embedded, layout, viewId, loadGeneration }: {
  records: TableRecord[];
  datasetRecords: TableRecord[];
  previewIds?: readonly string[];
  pageSize: number;
  embedded: boolean;
  layout: TableViewType | undefined;
  viewId: string | null;
  loadGeneration: number;
}) {
  const [page, setPage] = useState(0);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [pending, setPending] = useState<{ id: string; viewId: string | null; loadGeneration: number; embedded: boolean } | null>(null);
  const setPendingRecordId = useCallback((id: string | null) => {
    setPending(id ? { id, viewId, loadGeneration, embedded } : null);
  }, [viewId, loadGeneration, embedded]);

  useEffect(() => {
    setPage(0);
    setPinnedIds([]);
  }, [loadGeneration, viewId, embedded]);

  useEffect(() => {
    if (!pending) return;
    if (pending.viewId !== viewId || pending.loadGeneration !== loadGeneration || pending.embedded !== embedded) {
      setPending(null);
      return;
    }
    if (layout !== 'table') return;
    if (embedded && pinnedIds.includes(pending.id)) {
      setPending(null);
      return;
    }
    const index = records.findIndex((record) => record.id === pending.id);
    if (index < 0) return;
    setPage((current) => Math.max(current, Math.floor(index / pageSize)));
    setPending(null);
  }, [layout, embedded, pending, pinnedIds, pageSize, records, viewId, loadGeneration]);

  const pageCount = Math.max(1, Math.ceil(records.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  // 草稿行由数据集派生。之前直接写在两个 useMemo 的依赖里：每次渲染都是新数组，
  // 记忆化恒等失效，于是 5k 行的表在每次重渲染都要把整张表重建两遍（每次还多
  // 一次 Map(全量) 分配）。提到一层 memo 里，依赖才真正稳定。
  const draftRecords = useMemo(
    () => datasetRecords.filter((record) => !record.note_path),
    [datasetRecords],
  );
  const loadedPinnedIds = useMemo(() => embedded ? [...previewIds, ...pinnedIds] : [], [embedded, previewIds, pinnedIds]);
  const visibleRecords = useMemo(() => tableVisibleRecords(records, currentPage, pageSize,
    loadedPinnedIds, draftRecords),
  [records, currentPage, pageSize, loadedPinnedIds, draftRecords]);
  const nextPageRecords = useMemo(() => tableVisibleRecords(records, currentPage + 1, pageSize,
    loadedPinnedIds, draftRecords),
  [records, currentPage, pageSize, loadedPinnedIds, draftRecords]);
  const nextPageRecordCount = useMemo(() => {
    const visibleRecordIds = new Set(visibleRecords.map((record) => record.id));
    return nextPageRecords.filter((record) => !visibleRecordIds.has(record.id)).length;
  }, [visibleRecords, nextPageRecords]);
  const nextRecordId = records[(currentPage + 1) * pageSize]?.id ?? null;

  return { setPage, setPinnedIds, setPendingRecordId, pageCount, currentPage, visibleRecords, nextRecordId, nextPageRecordCount };
}
