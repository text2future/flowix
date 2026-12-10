import { useMemo } from 'react';
import type { NoteEntry } from '@platform/tauri/client';
import type { TableField, TableRecord } from './model';
import { groupTableRecordIndexes, tableGroupRows } from './view-index';
import { viewSortValue } from './view-records';

export function useTableGroupedRecords({ groupField, embedded, visibleRecords, renderedRecords, collapsed, fields, noteForRecord }: {
  groupField: string | null;
  embedded: boolean;
  visibleRecords: TableRecord[];
  renderedRecords: TableRecord[];
  collapsed: ReadonlySet<string>;
  fields: TableField[];
  noteForRecord: (record: TableRecord) => NoteEntry | undefined;
}) {
  const groups = useMemo(() => {
    if (!groupField) return null;
    // Embedded views show a bounded page while group counts cover all results.
    const visibleIds = embedded ? new Set(visibleRecords.map((record) => record.id)) : null;
    const records = visibleIds ? [...visibleRecords, ...renderedRecords.filter((record) => !visibleIds.has(record.id))] : renderedRecords;
    return groupTableRecordIndexes(records, (record) => viewSortValue(groupField, record, noteForRecord(record), fields))
      .map((group) => ({ ...group, records: group.indexes.map((index) => records[index]) }));
  }, [groupField, embedded, visibleRecords, renderedRecords, noteForRecord, fields]);
  const segments = useMemo(() => groups ? tableGroupRows(groups, renderedRecords, collapsed) : null,
    [groups, renderedRecords, collapsed]);
  return { groups, segments };
}
