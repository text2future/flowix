import type { TableRecord } from './model';

export const KANBAN_UNASSIGNED_GROUP_ID = '__kanban_unassigned__';

/** Build a view index once per data change instead of scanning every record per lane/day. */
export function groupRecordsByValue(
  records: TableRecord[],
  valueForRecord: (record: TableRecord) => unknown,
): ReadonlyMap<string, TableRecord[]> {
  const groups = new Map<string, TableRecord[]>();
  for (const record of records) {
    const value = valueForRecord(record);
    if (typeof value !== 'string' || !value) continue;
    const group = groups.get(value);
    if (group) group.push(record);
    else groups.set(value, [record]);
  }
  return groups;
}

/** Preserve each record's order within every distinct value, including an empty group. */
export function groupTableRecordIndexes(records: TableRecord[], valueForRecord: (record: TableRecord) => unknown): Array<{ label: string; indexes: number[] }> {
  const groups = new Map<string, { label: string; indexes: number[] }>();
  records.forEach((record, index) => {
    const raw = valueForRecord(record);
    const values = (Array.isArray(raw) ? raw : [raw]).filter((value) => value != null && String(value).trim() !== '');
    const labels = [...new Set(values.map((value) => typeof value === 'boolean' ? (value ? '是' : '否') : String(value)))];
    if (!labels.length) labels.push('');
    for (const label of labels) {
      const group = groups.get(label) ?? { label, indexes: [] };
      group.indexes.push(index);
      groups.set(label, group);
    }
  });
  const collator = new Intl.Collator(undefined, { numeric: true });
  return [...groups.values()].sort((a, b) => a.label === '' ? 1 : b.label === '' ? -1 : collator.compare(a.label, b.label));
}

export function tableGroupRows(groups: Array<{ label: string; records: TableRecord[] }>, loaded: TableRecord[], collapsed: ReadonlySet<string>) {
  const indexes = new Map(loaded.map((record, index) => [record.id, index]));
  return groups.flatMap((group) => [
    { type: 'group' as const, label: group.label, count: group.records.length, records: group.records, sample: group.records[0], id: JSON.stringify(['group', group.label]) },
    ...(collapsed.has(group.label) ? [] : group.records.flatMap((record) => {
      const index = indexes.get(record.id);
      return index === undefined ? [] : [{ type: 'row' as const, index, recordId: record.id, group: group.label, id: JSON.stringify(['row', group.label, record.id]) }];
    })),
  ]);
}
