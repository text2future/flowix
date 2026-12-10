import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import type { TableRecord } from './model';
import { useTableGroupedRecords } from './use-table-grouped-records';

it('counts the full embedded result while rendering only loaded, expanded rows', async () => {
  const records: TableRecord[] = ['a/one.md', 'a/two.md', 'b/three.md']
    .map((path) => ({ id: path, note_path: path, updated_at: '' }));
  let result!: ReturnType<typeof useTableGroupedRecords>;
  function Probe({ collapsed }: { collapsed: Set<string> }) {
    result = useTableGroupedRecords({ groupField: 'path', embedded: true, visibleRecords: records,
      renderedRecords: [records[0], records[2]], collapsed, fields: [], noteForRecord: () => undefined });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe collapsed={new Set()} />));
    expect(result.groups?.map((group) => [group.label, group.records.length])).toEqual([['a', 2], ['b', 1]]);
    expect(result.segments?.filter((segment) => segment.type === 'row').map((segment) => segment.recordId)).toEqual([records[0].id, records[2].id]);
    await act(async () => root.render(<Probe collapsed={new Set(['a'])} />));
    expect(result.segments?.filter((segment) => segment.type === 'row').map((segment) => segment.recordId)).toEqual([records[2].id]);
    expect(result.groups?.[0].records).toHaveLength(2);
  } finally { act(() => root.unmount()); }
});
