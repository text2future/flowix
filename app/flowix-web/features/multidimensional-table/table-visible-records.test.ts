import { expect, it } from 'vitest';
import type { TableRecord } from './model';
import { hasMoreTableRecords, tableVisibleRecords } from './table-visible-records';

const row = (id: string, note_path = `${id}.md`): TableRecord => ({ id, note_path, updated_at: '' });

it('appends pages and keeps a newly added draft at the visible bottom without duplicates', () => {
  const records = Array.from({ length: 25 }, (_, index) => row(String(index)));
  const draft = row('draft', '');
  const all = [...records, draft];
  expect(tableVisibleRecords(all, 0, 10, ['draft']).map((item) => item.id))
    .toEqual([...records.slice(0, 10).map((item) => item.id), 'draft']);
  expect(tableVisibleRecords(all, 1, 10, ['draft']).map((item) => item.id))
    .toEqual([...records.slice(0, 20).map((item) => item.id), 'draft']);
  expect(tableVisibleRecords(all, 2, 10, ['draft'])).toEqual(all);
  expect(tableVisibleRecords(records, 0, 10, ['draft'], [draft]).at(-1)).toEqual(draft);
});

it('hides load more when pinned rows complete the visible list', () => {
  const records = Array.from({ length: 11 }, (_, index) => row(String(index)));
  expect(hasMoreTableRecords(records, tableVisibleRecords(records, 0, 10, []))).toBe(true);
  expect(hasMoreTableRecords(records, tableVisibleRecords(records, 0, 10, ['10']))).toBe(false);
  expect(hasMoreTableRecords(records, tableVisibleRecords(records, 1, 10, []))).toBe(false);
});
