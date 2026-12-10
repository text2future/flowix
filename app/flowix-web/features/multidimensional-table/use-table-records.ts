import { useMemo, useRef } from 'react';
import type { NoteEntry } from '@platform/tauri/client';
import { collectionConditionRecords, collectionDatasetRecords } from './collection-records';
import { createUuidV7, type MultidimensionalTableDocument, type TableField, type TableRecord, type TableView } from './model';
import { applyTableView } from './view-records';

/** Derive the dataset and active view from the same note snapshot. */
export function useTableRecords({ document, notes, fields, view, noteForRecord }: {
  document: MultidimensionalTableDocument | null;
  notes: NoteEntry[];
  fields: TableField[];
  view: TableView | undefined;
  noteForRecord: (record: TableRecord) => NoteEntry | undefined;
}) {
  const conditionIds = useRef(new Map<string, string>());
  const conditionRecords = useMemo(() => {
    if (!document || !document.dataset.schema.fields[0]) return [];
    return collectionConditionRecords({
      document, notes, filterFields: fields,
      recordIdFor: (path) => {
        const existing = conditionIds.current.get(path);
        if (existing) return existing;
        const id = `rec_${createUuidV7()}`;
        conditionIds.current.set(path, id);
        return id;
      },
    });
  }, [document, notes, fields]);
  const conditionRecordIds = useMemo(() => new Set(conditionRecords.map((record) => record.id)), [conditionRecords]);
  const datasetRecords = useMemo(() => document
    ? collectionDatasetRecords({ document, notes, filterFields: fields, conditionRecords })
    : conditionRecords, [document, notes, fields, conditionRecords]);
  const visibleRecords = useMemo(() => document
    ? applyTableView(datasetRecords, view, fields, document.dataset.schema.primary_field_id, noteForRecord)
    : datasetRecords, [document, datasetRecords, view, fields, noteForRecord]);
  return { conditionRecords, conditionRecordIds, datasetRecords, visibleRecords };
}
