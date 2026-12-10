import { expect, it, vi } from 'vitest';
import { createTableDocument, type TableRecord } from './model';
import type { NoteEntry } from '@platform/tauri/client';
import { AutoColumnValueCache, computeAutoSizedColumns } from './table-auto-columns';

it('uses all records for each visible column and resolves each note only once', () => {
  const document = createTableDocument();
  document.dataset.schema.fields.push({ id: 'field-text', type: 'Text', property_key: 'description', name: 'Description' });
  const view = document.views.items[0];
  view.config.visible_fields = document.dataset.schema.fields.map((field) => field.id);
  const records: TableRecord[] = ['one.md', 'two.md'].map((path) => ({ id: path, note_path: path, updated_at: '' }));
  const lookup = vi.fn(() => undefined);
  const columns = computeAutoSizedColumns({ document, activeView: view, columnSizingRecords: records,
    noteForRecord: lookup, notebookPath: null, propertyFields: [], conditionRecordIds: new Set(), t: (key) => key });
  expect(columns).toHaveLength(2);
  expect(columns.every((column) => column.textValues?.length === records.length)).toBe(true);
  expect(lookup).toHaveBeenCalledTimes(records.length);
});

it('reuses unchanged values and invalidates edits, field changes, removals and condition markers', () => {
  const document = createTableDocument();
  document.dataset.schema.fields.push({ id: 'field-text', type: 'Text', property_key: 'description', name: 'Description' });
  const view = document.views.items[0];
  view.config.visible_fields = document.dataset.schema.fields.map((field) => field.id);
  const records: TableRecord[] = ['one.md', 'two.md'].map((path) => ({ id: path, note_path: path, updated_at: '' }));
  const notes = new Map<string, NoteEntry>(records.map((record) => [record.note_path, {
    relativePath: record.note_path, title: record.note_path, preview: '', thumbnail: null,
    tags: [], todos: [], agents: [], createdAt: 0, updatedAt: 0, favorited: false,
    icon: null, colors: [], properties: { description: record.note_path },
  }]));
  const cache = new AutoColumnValueCache();
  const make = (rows = records, conditions = new Set<string>()) => computeAutoSizedColumns({ document, activeView: view,
    columnSizingRecords: rows, noteForRecord: (record) => notes.get(record.note_path), notebookPath: null,
    propertyFields: [], conditionRecordIds: conditions, t: (key) => key, cache });
  const first = make();
  const second = make();
  expect(second[1].textValues?.[0]).toBe(first[1].textValues?.[0]);
  notes.set('one.md', { ...notes.get('one.md')!, properties: { description: 'changed' } });
  const edited = make();
  expect(edited[1].textValues?.[0]?.text).toBe('changed');
  expect(edited[1].textValues?.[1]).toBe(first[1].textValues?.[1]);
  const marked = make(records, new Set(['two.md']));
  expect(marked[0].textValues?.[1]?.extraWidth).toBe(39);
  expect(make([records[0]])[1].textValues).toHaveLength(1);
  document.dataset.schema.fields[1] = { ...document.dataset.schema.fields[1], property_key: 'other' };
  expect(make()[1].textValues?.[0]?.text).toBe('');
});
