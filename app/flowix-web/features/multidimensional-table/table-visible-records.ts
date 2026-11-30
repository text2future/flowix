import type { TableRecord } from './model';

/** Keep newly added rows accessible without loading all preceding pages. */
export function tableVisibleRecords(records: TableRecord[], page: number, pageSize: number, pinnedIds: readonly string[], drafts: TableRecord[] = []): TableRecord[] {
  const loaded = records.slice(0, (page + 1) * pageSize);
  const loadedIds = new Set(loaded.map((record) => record.id));
  const available = new Map([...drafts, ...records].map((record) => [record.id, record]));
  for (const id of pinnedIds) {
    const record = available.get(id);
    if (record && !loadedIds.has(id)) {
      loaded.push(record);
      loadedIds.add(id);
    }
  }
  return loaded;
}

export function hasMoreTableRecords(records: TableRecord[], visible: TableRecord[]): boolean {
  const visibleIds = new Set(visible.map((record) => record.id));
  return records.some((record) => !visibleIds.has(record.id));
}
