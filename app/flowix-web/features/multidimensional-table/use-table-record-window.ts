import { useEffect, useMemo, useState } from 'react';
import type { TableRecord, TableViewType } from './model';
import { tableVisibleRecords } from './table-visible-records';

/** Owns the visible table window and temporary rows created outside that window. */
export function useTableRecordWindow({ records, datasetRecords, pageSize, embedded, layout, viewId, loadGeneration }: {
  records: TableRecord[];
  datasetRecords: TableRecord[];
  pageSize: number;
  embedded: boolean;
  layout: TableViewType | undefined;
  viewId: string | null;
  loadGeneration: number;
}) {
  const [page, setPage] = useState(0);
  const [pinnedIds, setPinnedIds] = useState<string[]>([]);
  const [pendingRecordId, setPendingRecordId] = useState<string | null>(null);

  useEffect(() => {
    setPage(0);
    setPinnedIds([]);
  }, [loadGeneration, viewId, embedded]);

  useEffect(() => {
    if (layout !== 'table' || !pendingRecordId) return;
    if (embedded && pinnedIds.includes(pendingRecordId)) {
      setPendingRecordId(null);
      return;
    }
    const index = records.findIndex((record) => record.id === pendingRecordId);
    if (index < 0) return;
    setPage((current) => Math.max(current, Math.floor(index / pageSize)));
    setPendingRecordId(null);
  }, [layout, embedded, pendingRecordId, pinnedIds, pageSize, records]);

  const pageCount = Math.max(1, Math.ceil(records.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const visibleRecords = useMemo(() => tableVisibleRecords(records, currentPage, pageSize,
    embedded ? pinnedIds : [], datasetRecords.filter((record) => !record.note_path)),
  [records, currentPage, pageSize, embedded, pinnedIds, datasetRecords]);
  const nextPageRecords = useMemo(() => tableVisibleRecords(records, currentPage + 1, pageSize,
    embedded ? pinnedIds : [], datasetRecords.filter((record) => !record.note_path)),
  [records, currentPage, pageSize, embedded, pinnedIds, datasetRecords]);
  const nextPageRecordCount = useMemo(() => {
    const visibleRecordIds = new Set(visibleRecords.map((record) => record.id));
    return nextPageRecords.filter((record) => !visibleRecordIds.has(record.id)).length;
  }, [visibleRecords, nextPageRecords]);
  const nextRecordId = records[(currentPage + 1) * pageSize]?.id ?? null;

  return { setPage, setPinnedIds, setPendingRecordId, pageCount, currentPage, visibleRecords, nextRecordId, nextPageRecordCount };
}
