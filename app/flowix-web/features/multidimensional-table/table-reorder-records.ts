import type { TableRecord } from './model';

/** Reorder explicit records without silently treating a stale anchor as the end. */
export function reorderExplicitTableRecords(
  records: readonly TableRecord[],
  sourceId: string,
  beforeId: string | null,
): TableRecord[] | null {
  const source = records.find((record) => record.id === sourceId);
  if (!source || beforeId === sourceId) return null;
  const remaining = records.filter((record) => record.id !== sourceId);
  const target = beforeId === null ? remaining.length : remaining.findIndex((record) => record.id === beforeId);
  if (target < 0) return null;
  return [...remaining.slice(0, target), source, ...remaining.slice(target)];
}

/** Map a boundary in the full view to the next persistable explicit record. */
export function explicitAnchorForViewBoundary(
  viewIds: readonly string[],
  explicitIds: ReadonlySet<string>,
  boundary: number,
  sourceId?: string,
): string | null | undefined {
  if (!Number.isInteger(boundary) || boundary < 0 || boundary > viewIds.length) return undefined;
  for (let index = boundary; index < viewIds.length; index += 1) {
    const id = viewIds[index];
    if (id !== sourceId && explicitIds.has(id)) return id;
  }
  return null;
}
