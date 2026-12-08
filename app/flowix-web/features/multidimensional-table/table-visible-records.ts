import type { TableRecord } from './model';

/** Keep newly added rows accessible without loading all preceding pages. */
export function tableVisibleRecords(records: TableRecord[], page: number, pageSize: number, pinnedIds: readonly string[], drafts: TableRecord[] = []): TableRecord[] {
  const loaded = records.slice(0, (page + 1) * pageSize);
  if (pinnedIds.length === 0) return loaded;
  // 只有「固定行」才需要在全量记录里回查。没有固定行时上面的早退能省掉一次
  // 全表 Map 构建——表格滚动翻页时这是每次渲染的固定开销。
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
