import { describe, expect, it, vi } from 'vitest';
import type { NoteEntry } from '@platform/tauri/client';
import { createTableDocument, type TableRecord } from './model';
import { applyTableView } from './view-records';

const record = (path: string): TableRecord => ({ id: path, note_path: path, updated_at: '' });
const note = (path: string, updatedAt: number, workflow: string): NoteEntry => ({
  relativePath: path,
  title: path,
  preview: '',
  thumbnail: null,
  tags: [],
  todos: [],
  agents: [],
  createdAt: updatedAt - 100,
  updatedAt,
  favorited: false,
  icon: null,
  colors: [],
  properties: { workflow },
});

describe('applyTableView', () => {
  it('preserves natural, stable multi-field ordering while resolving each note once for sorting', () => {
    const document = createTableDocument();
    const records = [record('item10.md'), record('item2.md'), record('item02.md')];
    const lookup = vi.fn((item: TableRecord) => note(item.note_path, 1, 'same'));
    const view = { ...document.views.items[0], sort: [
      { field: 'workflow', direction: 'asc' as const },
      { field: 'file_name', direction: 'asc' as const },
    ] };
    expect(applyTableView(records, view, document.dataset.schema.fields, document.dataset.schema.primary_field_id, lookup))
      .toEqual([records[1], records[2], records[0]]);
    expect(lookup).toHaveBeenCalledTimes(records.length);
  });
  it('orders new views by creation time, regardless of subsequent edits', () => {
    const document = createTableDocument();
    const records = [record('new.md'), record('old.md')];
    const notes = new Map([
      ['new.md', { ...note('new.md', 200, ''), createdAt: 200 }],
      ['old.md', { ...note('old.md', 300, ''), createdAt: 100 }],
    ]);
    expect(document.views.items[0].sort).toEqual([{ field: 'created_at', direction: 'asc' }]);
    expect(applyTableView(records, document.views.items[0], document.dataset.schema.fields, document.dataset.schema.primary_field_id, (item) => notes.get(item.note_path)))
      .toEqual([records[1], records[0]]);
  });

  it('filters and sorts the shared dataset before layouts consume it', () => {
    const document = createTableDocument();
    const view = {
      ...document.views.items[0],
      filter: { all: [{ field: 'workflow', op: 'contains', value: 'keep' }], any: [] },
      sort: [{ field: 'modified_at', direction: 'desc' as const }],
    };
    const records = [record('old.md'), record('skip.md'), record('new.md')];
    const notes = new Map([
      ['old.md', note('old.md', 10, 'keep')],
      ['skip.md', note('skip.md', 30, 'skip')],
      ['new.md', note('new.md', 20, 'keep')],
    ]);

    const lookup = vi.fn((item: TableRecord) => notes.get(item.note_path));
    expect(applyTableView(records, view, document.dataset.schema.fields, document.dataset.schema.primary_field_id, lookup))
      .toEqual([records[2], records[0]]);
    expect(lookup).toHaveBeenCalledTimes(records.length);
  });

  it('keeps draft records when a view has no filter rules', () => {
    const document = createTableDocument();
    const draft = record('');
    expect(applyTableView([draft], document.views.items[0], document.dataset.schema.fields, document.dataset.schema.primary_field_id, () => undefined))
      .toEqual([draft]);
  });
});

it('sorts builtin metadata using raw values, keeps missing notes last, and clears to dataset order', () => {
  const document = createTableDocument();
  const records = [record('z/first.md'), record('a/second.md'), record('missing.md')];
  const notes = new Map([
    [records[0].note_path, { ...note(records[0].note_path, 20, ''), sizeBytes: 900_000 }],
    [records[1].note_path, { ...note(records[1].note_path, 10, ''), sizeBytes: 10_000_000 }],
  ]);
  const apply = (field: string, direction: 'asc' | 'desc') => applyTableView(records,
    { ...document.views.items[0], sort: [{ field, direction }] }, document.dataset.schema.fields,
    document.dataset.schema.primary_field_id, (record) => notes.get(record.note_path));
  expect(apply('__note_size__', 'asc')).toEqual(records);
  expect(apply('__note_size__', 'desc')).toEqual([records[1], records[0], records[2]]);
  for (const field of ['__note_created_at__', '__note_updated_at__', '__note_relative_path__']) {
    expect(apply(field, 'asc')).toEqual([records[1], records[0], records[2]]);
  }
  expect(applyTableView(records, { ...document.views.items[0], sort: [] }, document.dataset.schema.fields,
    document.dataset.schema.primary_field_id, (record) => notes.get(record.note_path))).toEqual(records);
});

it('sorts pin and description presets using pending property values and keeps missing notes last', () => {
  const document = createTableDocument();
  const records = [record('one.md'), record('two.md'), record('missing.md')];
  const notes = [
    { ...note('one.md', 0, ''), favorited: true, properties: { flowix_favorited: false, description: 'B' } },
    { ...note('two.md', 0, ''), favorited: false, properties: { flowix_favorited: true, description: 'A' } },
  ];
  const apply = (field: string, direction: 'asc' | 'desc') => applyTableView(records,
    { ...document.views.items[0], sort: [{ field, direction }] }, document.dataset.schema.fields,
    document.dataset.schema.primary_field_id, (item) => notes.find((note) => note.relativePath === item.note_path));
  expect(apply('__note_pinned__', 'desc')).toEqual([records[1], records[0], records[2]]);
  expect(apply('__note_pinned__', 'asc')).toEqual(records);
  expect(apply('__note_description__', 'asc')).toEqual([records[1], records[0], records[2]]);
});

it('sorts array properties naturally and keeps missing values last in either direction', () => {
  const document = createTableDocument();
  const records = [record('ten.md'), record('two.md'), record('empty.md'), record('missing.md')];
  const notes = [
    { ...note('ten.md', 0, ''), properties: { labels: ['item10', 'x'] } },
    { ...note('two.md', 0, ''), properties: { labels: ['item2', 'x'] } },
    { ...note('empty.md', 0, ''), properties: { labels: [] } },
  ];
  const apply = (direction: 'asc' | 'desc') => applyTableView(records,
    { ...document.views.items[0], sort: [{ field: 'labels', direction }] }, document.dataset.schema.fields,
    document.dataset.schema.primary_field_id, (item) => notes.find((entry) => entry.relativePath === item.note_path));
  expect(apply('asc')).toEqual([records[2], records[1], records[0], records[3]]);
  expect(apply('desc')).toEqual([records[0], records[1], records[2], records[3]]);
});
