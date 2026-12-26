import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { TableRecord } from './model';

type TableRowSelectionInput = {
  datasetRecords: readonly TableRecord[];
  visibleRecords: readonly TableRecord[];
  renderedTableRecords: readonly TableRecord[];
  tableElementRef: RefObject<HTMLTableElement | null>;
};

/** Keep selection across render windows while limiting select-all to the current loading mode. */
export function useTableRowSelection({
  datasetRecords, visibleRecords, renderedTableRecords, tableElementRef,
}: TableRowSelectionInput) {
  const [selectedTableRecordIds, setSelectedTableRecordIds] = useState<Set<string>>(() => new Set());
  const selectedTableRecordIdsRef = useRef(selectedTableRecordIds);
  selectedTableRecordIdsRef.current = selectedTableRecordIds;
  const clearSelection = useCallback(() => setSelectedTableRecordIds(new Set()), []);
  const deselectTableRecord = useCallback((recordId: string) => {
    setSelectedTableRecordIds((current) => {
      if (!current.has(recordId)) return current;
      const next = new Set(current);
      next.delete(recordId);
      return next;
    });
  }, []);

  useEffect(() => {
    const visibleIds = new Set(visibleRecords.map((record) => record.id));
    for (const record of datasetRecords) if (!record.note_path) visibleIds.add(record.id);
    setSelectedTableRecordIds((current) => {
      if ([...current].every((id) => visibleIds.has(id))) return current;
      return new Set([...current].filter((id) => visibleIds.has(id)));
    });
  }, [datasetRecords, visibleRecords]);

  const renderedTableRecordIds = useMemo(() => new Set(renderedTableRecords.map((record) => record.id)), [renderedTableRecords]);
  const selectedRenderedRecordCount = useMemo(() => {
    let count = 0;
    for (const id of selectedTableRecordIds) if (renderedTableRecordIds.has(id)) count += 1;
    return count;
  }, [renderedTableRecordIds, selectedTableRecordIds]);

  const selectForContextMenu = useCallback((recordId: string) => {
    setSelectedTableRecordIds((current) => current.has(recordId) ? current : new Set([recordId]));
  }, []);

  const toggleTableRecord = useCallback((recordId: string) => {
    setSelectedTableRecordIds((current) => {
      const next = new Set(current);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
      return next;
    });
  }, []);

  const toggleAllTableRecords = useCallback(() => {
    setSelectedTableRecordIds((current) => renderedTableRecords.length > 0 && renderedTableRecords.every((record) => current.has(record.id))
      ? new Set()
      : new Set(renderedTableRecords.map((record) => record.id)));
  }, [renderedTableRecords]);

  const hasSelectedRows = selectedTableRecordIds.size > 0;
  useEffect(() => {
    if (!hasSelectedRows) return;
    const clearSelectionOnOtherArea = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('.multidimensional-table__row-context-menu')) return;
      const table = tableElementRef.current;
      const selectionControl = target.closest('.multidimensional-table__row-selection-checkbox, .multidimensional-table__header-selection-control');
      if (table && selectionControl && table.contains(selectionControl)) return;
      const selectedRow = target.closest('tbody tr[data-selected="true"]');
      if (table && selectedRow && table.contains(selectedRow)) return;
      clearSelection();
    };
    window.document.addEventListener('pointerdown', clearSelectionOnOtherArea, true);
    return () => window.document.removeEventListener('pointerdown', clearSelectionOnOtherArea, true);
  }, [clearSelection, hasSelectedRows, tableElementRef]);

  return {
    selectedTableRecordIds, selectedTableRecordIdsRef, selectedRenderedRecordCount, renderedTableRecordIds,
    selectForContextMenu, toggleTableRecord, toggleAllTableRecords, clearSelection, deselectTableRecord,
  };
}
