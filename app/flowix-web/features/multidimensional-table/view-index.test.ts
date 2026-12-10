import { describe, expect, it } from 'vitest';
import { groupTableRecordIndexes, tableGroupRows, groupRecordsByValue } from './view-index';
import type { TableRecord } from './model';

describe('groupRecordsByValue', () => {
  it('preserves order and skips empty values', () => {
    const records = ['a', 'b', 'c', 'd'].map((id) => ({ id, note_path: `${id}.md`, updated_at: '' } satisfies TableRecord));
    const values: Record<string, string> = { a: 'todo', b: '', c: 'done', d: 'todo' };
    const grouped = groupRecordsByValue(records, (record) => values[record.id]);
    expect(grouped.get('todo')?.map((record) => record.id)).toEqual(['a', 'd']);
    expect(grouped.get('done')?.map((record) => record.id)).toEqual(['c']);
    expect(grouped.has('')).toBe(false);
  });
});


describe('table grouping', () => {
  it('groups multiple values once, retains order, and puts missing values last', () => {
    const records = ['a', 'b', 'c', 'd'].map((id) => ({ id, note_path: id, updated_at: '' }));
    const values: Record<string, unknown> = { a: ['团队', '状态', '团队'], b: null, c: ['状态'], d: false };
    expect(groupTableRecordIndexes(records, (record) => values[record.id])).toEqual([
      { label: '否', indexes: [3] }, { label: '团队', indexes: [0] },
      { label: '状态', indexes: [0, 2] }, { label: '', indexes: [1] },
    ]);
  });
});


it('keeps full group counts while bounding loaded rows and produces unique virtual keys', () => {
  const records = Array.from({ length: 5000 }, (_, index) => ({ id: String(index), note_path: `${index}.md`, updated_at: '' }));
  const groups = [{ label: 'A', records }, { label: 'B', records: [records[0]] }];
  const rows = tableGroupRows(groups, records.slice(0, 20), new Set(['B']));
  expect(rows).toHaveLength(22);
  expect(rows[0]).toMatchObject({ type: 'group', count: 5000 });
  expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  const expanded = tableGroupRows(groups, records.slice(0, 20), new Set());
  expect(expanded.filter((row) => row.type === 'row' && row.recordId === '0')).toHaveLength(2);
  expect(new Set(expanded.map((row) => row.id)).size).toBe(expanded.length);
});
