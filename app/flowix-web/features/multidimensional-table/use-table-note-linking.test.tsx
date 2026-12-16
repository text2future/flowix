import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createTableDocument, type TableRecord } from './model';
import { useTableNoteLinking, type UseTableNoteLinkingInput } from './use-table-note-linking';
import type { NoteEntry } from '@platform/tauri/client';
import type { NoteDeleteBatchRequest } from '@/types/note-item';

const mocks = vi.hoisted(() => ({ pruneMissing: vi.fn(), create: vi.fn(), error: vi.fn(), rename: vi.fn(), setProperties: vi.fn() }));
vi.mock('@platform/tauri/client', () => ({ notes: { pruneMissing: mocks.pruneMissing }, collections: { createNote: mocks.create }, files: {} }));
vi.mock('@/lib/toast', () => ({ toast: { error: mocks.error } }));
vi.mock('@features/document/public/file-operations-api', () => ({ renameMarkdownTitle: mocks.rename }));
vi.mock('@features/document/public/path-properties', () => ({ setDocumentProperties: mocks.setProperties }));

it('creates and links a draft through the backend in one operation', async () => {
  const table = createTableDocument();
  const record = { id: 'draft', note_path: '', updated_at: '' };
  const notePath = `.flowix/database/${table.collection.id}/new.md`;
  mocks.create.mockResolvedValueOnce({ entry: { relativePath: notePath, title: 'new' }, notePath, collectionContent: null });
  const save = vi.fn();
  const input = {
    session: { document: table, saving: false, setSaving: vi.fn(), save, setNotes: vi.fn(), requestTableReload: vi.fn(), acceptContent: vi.fn(),
      resolvedNotebookId: 'nb', loadSequenceRef: { current: 1 }, isCurrentSession: () => true },
    noteField: table.dataset.schema.fields[0], editable: true, notebookPath: '/book', visibleRecords: [record], setPendingTablePageRecordId: vi.fn(),
  } as unknown as UseTableNoteLinkingInput;
  let linking!: ReturnType<typeof useTableNoteLinking>;
  function Probe() { linking = useTableNoteLinking(input); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => { expect(await linking.createAndLinkRecordNote('draft', 'new')).toBe(true); });
    expect(mocks.create).toHaveBeenCalledWith('nb', table.collection.id, 'new', table.collection.revision, 'draft');
    expect(save).not.toHaveBeenCalled();
  } finally { act(() => root.unmount()); }
});

it('reloads the table and notes together after renaming a linked note', async () => {
  mocks.rename.mockResolvedValueOnce({ changed: true, filename: 'new.md' });
  const table = createTableDocument();
  const note = { relativePath: '.flowix/database/col/old.md', title: 'old' } as NoteEntry;
  const requestTableSync = vi.fn();
  const setNotes = vi.fn();
  const setSaving = vi.fn();
  const input = {
    session: { document: table, saving: false, setSaving, setNotes, requestTableSync,
      loadSequenceRef: { current: 1 }, isCurrentSession: () => true },
    editable: true, notebookPath: '/book', notebookId: 'nb',
  } as unknown as UseTableNoteLinkingInput;
  let linking!: ReturnType<typeof useTableNoteLinking>;
  function Probe() { linking = useTableNoteLinking(input); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => { await linking.renameLinkedNote('rec', note, 'new'); });
    expect(requestTableSync).toHaveBeenCalledWith(note.relativePath, '.flowix/database/col/new.md');
    expect(setNotes).not.toHaveBeenCalled();
    expect(setSaving.mock.calls).toEqual([[true], [false]]);
  } finally { act(() => root.unmount()); }
});

it('appends a new draft to the stored records and opens its primary cell', async () => {
  const table = createTableDocument();
  const existing: TableRecord = { id: 'existing', note_path: 'note.md', updated_at: '' };
  table.dataset.records.include = [existing];
  const save = vi.fn(async (_next: typeof table) => true);
  const setPendingTablePageRecordId = vi.fn();
  const setAutoOpenPrimaryRecordId = vi.fn();
  const input = {
    session: { document: table, saving: false, setSaving: vi.fn(), save, loadSequenceRef: { current: 1 }, isCurrentSession: () => true },
    noteField: table.dataset.schema.fields[0], editable: true,
    setPendingTablePageRecordId, setAutoOpenPrimaryRecordId,
  } as unknown as UseTableNoteLinkingInput;
  let linking!: ReturnType<typeof useTableNoteLinking>;
  function Probe() { linking = useTableNoteLinking(input); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => linking.addDraftRecordAndOpenNoteEditor());
    const records = save.mock.calls[0][0].dataset.records.include;
    expect(records[0]).toEqual(existing);
    expect(records[1].note_path).toBe('');
    expect(setAutoOpenPrimaryRecordId).toHaveBeenCalledWith(records[1].id);
    expect(setPendingTablePageRecordId).toHaveBeenCalledWith(records[1].id);
  } finally { act(() => root.unmount()); }
});

it.each(['deleteRecord', 'deleteTableRow'] as const)('%s requests file deletion for a linked note', async (action) => {
  const table = createTableDocument();
  const record: TableRecord = { id: 'rec_1', note_path: 'database/test/note.md', updated_at: new Date().toISOString() };
  table.dataset.records.include = [record];
  const note = { relativePath: record.note_path, title: 'note' } as NoteEntry;
  const save = vi.fn();
  const input = {
    session: { document: table, saving: false, save, resolvedNotebookId: 'nb' },
    editable: true, notebookId: 'nb', notebookPath: '/book', visibleRecords: [record], noteForRecord: () => note,
  } as unknown as UseTableNoteLinkingInput;
  let linking!: ReturnType<typeof useTableNoteLinking>;
  function Probe() { linking = useTableNoteLinking(input); return null; }
  const listener = vi.fn();
  window.addEventListener('flowix:request-delete-memo', listener);
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    act(() => linking[action](record.id));
    expect(listener).toHaveBeenCalledOnce();
    expect((listener.mock.calls[0][0] as CustomEvent).detail).toMatchObject({ notebookId: 'nb', relativePath: record.note_path });
    expect(save).not.toHaveBeenCalled();
    expect(table.dataset.records.exclude).toEqual([]);
  } finally {
    window.removeEventListener('flowix:request-delete-memo', listener);
    act(() => root.unmount());
  }
});

it('removes an explicitly linked row without requesting deletion of its file', async () => {
  const table = createTableDocument();
  const record: TableRecord = { id: 'rec_1', note_path: 'database/test/note.md', updated_at: new Date().toISOString() };
  table.dataset.records.include = [record];
  const save = vi.fn();
  const note = { relativePath: record.note_path, title: 'note' } as NoteEntry;
  const input = {
    session: { document: table, saving: false, save, resolvedNotebookId: 'nb' },
    editable: true, notebookId: 'nb', notebookPath: '/book', currentFilePath: '/book/table.md',
    visibleRecords: [record], noteForRecord: () => note,
  } as unknown as UseTableNoteLinkingInput;
  let linking!: ReturnType<typeof useTableNoteLinking>;
  function Probe() { linking = useTableNoteLinking(input); return null; }
  const listener = vi.fn();
  window.addEventListener('flowix:request-delete-memo', listener);
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => linking.removeTableRow(record.id));
    expect(listener).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledOnce();
    expect(save.mock.calls[0][0].dataset.records.include).toEqual([]);
  } finally {
    window.removeEventListener('flowix:request-delete-memo', listener);
    act(() => root.unmount());
  }
});

it('excludes an automatically collected row instead of removing its source note', async () => {
  const table = createTableDocument();
  const field = { id: 'fld_00000000000000000000000000000002', type: 'Text' as const, property_key: 'status', name: 'Status' };
  table.dataset.schema.fields.push(field);
  table.dataset.filter = { all: [{ field: field.property_key, op: 'eq', value: 'done' }], any: [] };
  const record: TableRecord = { id: 'rec_1', note_path: `.flowix/database/${table.collection.id}/note.md`, updated_at: new Date().toISOString() };
  table.dataset.records.include = [record];
  const note = { relativePath: record.note_path, title: 'note', properties: { [field.property_key ?? '']: 'done' } } as NoteEntry;
  const save = vi.fn();
  const input = {
    session: { document: table, saving: false, save, resolvedNotebookId: 'nb' },
    editable: true, notebookId: 'nb', notebookPath: '/book', currentFilePath: '/book/table.md',
    visibleRecords: [record], collectionFilterFields: [field], noteForRecord: () => note,
  } as unknown as UseTableNoteLinkingInput;
  let linking!: ReturnType<typeof useTableNoteLinking>;
  function Probe() { linking = useTableNoteLinking(input); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => linking.removeTableRow(record.id));
    const next = save.mock.calls[0][0];
    expect(next.dataset.records.include).toEqual([]);
    expect(next.dataset.records.exclude).toEqual([{ note_path: record.note_path }]);
  } finally { act(() => root.unmount()); }
});

it('removes an empty draft without requesting deletion of a file', async () => {
  const table = createTableDocument();
  const record: TableRecord = { id: 'rec_1', note_path: '', updated_at: new Date().toISOString() };
  table.dataset.records.include = [record];
  const save = vi.fn();
  const input = { session: { document: table, saving: false, save }, editable: true, visibleRecords: [record], noteForRecord: () => undefined } as unknown as UseTableNoteLinkingInput;
  let linking!: ReturnType<typeof useTableNoteLinking>;
  function Probe() { linking = useTableNoteLinking(input); return null; }
  const listener = vi.fn();
  window.addEventListener('flowix:request-delete-memo', listener);
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    act(() => { void linking.deleteTableRow(record.id); });
    expect(listener).not.toHaveBeenCalled();
    expect(save.mock.calls[0][0].dataset.records.include).toEqual([]);
  } finally {
    window.removeEventListener('flowix:request-delete-memo', listener);
    act(() => root.unmount());
  }
});

it('retries the date on the committed calendar note before allowing a new note', async () => {
  mocks.create.mockClear();
  mocks.error.mockClear();
  mocks.setProperties.mockReset();
  const table = createTableDocument();
  const fieldId = 'fld_due';
  table.dataset.schema.fields.push({ id: fieldId, type: 'Date', property_key: 'due' });
  const notePath = `.flowix/database/${table.collection.id}/new.md`;
  const nextPath = `.flowix/database/${table.collection.id}/next.md`;
  mocks.create
    .mockResolvedValueOnce({ entry: { relativePath: notePath, title: 'new', properties: {} }, notePath, collectionContent: null })
    .mockResolvedValueOnce({ entry: { relativePath: nextPath, title: 'next', properties: {} }, notePath: nextPath, collectionContent: null });
  mocks.setProperties.mockResolvedValueOnce(false).mockResolvedValue(true);
  const input = {
    session: {
      document: table, saving: false, setSaving: vi.fn(), setNotes: vi.fn(), requestTableReload: vi.fn(),
      reportSaveFailure: vi.fn(), resolvedNotebookId: 'nb', loadSequenceRef: { current: 1 }, isCurrentSession: () => true,
    },
    noteField: table.dataset.schema.fields[0], editable: true, notebookPath: '/book',
  } as unknown as UseTableNoteLinkingInput;
  let linking!: ReturnType<typeof useTableNoteLinking>;
  function Probe() { linking = useTableNoteLinking(input); return null; }
  const root = createRoot(document.createElement('div'));
  const calendar = { viewId: 'calendar', fieldId, date: '2026-12-12' };
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => {
      expect(await linking.createBlankNote('未命名笔记', calendar)).toBeUndefined();
    });
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.error).toHaveBeenCalledWith(expect.stringContaining(notePath));
    await act(async () => {
      const retried = await linking.createBlankNote('未命名笔记', { ...calendar, date: '2026-12-13' });
      expect(retried?.entry).toMatchObject({ relativePath: notePath, properties: { due: '2026-12-12' } });
    });
    expect(mocks.create).toHaveBeenCalledOnce();
    expect(mocks.setProperties).toHaveBeenLastCalledWith(`/book/${notePath}`, { due: '2026-12-12' }, { due: 'Date' });
    await act(async () => {
      expect((await linking.createBlankNote('未命名笔记', calendar))?.entry.relativePath).toBe(nextPath);
    });
    expect(mocks.create).toHaveBeenCalledTimes(2);
  } finally { act(() => root.unmount()); }
});


it('queues one batch confirmation for distinct files and removes only selected empty rows after confirmation', async () => {
  const table = createTableDocument();
  const draft: TableRecord = { id: 'draft', note_path: '', updated_at: '' };
  const keep: TableRecord = { id: 'keep', note_path: '', updated_at: '' };
  const first: TableRecord = { id: 'first', note_path: 'notes/first.md', updated_at: '' };
  const second: TableRecord = { id: 'second', note_path: 'notes/second.md', updated_at: '' };
  table.dataset.records.include = [draft, keep, first, second];
  const save = vi.fn(async () => true);
  const input = {
    session: {
      document: table, saving: false, save, resolvedNotebookId: 'nb',
      loadSequenceRef: { current: 1 }, isCurrentSession: () => true,
    },
    editable: true,
  } as unknown as UseTableNoteLinkingInput;
  let linking!: ReturnType<typeof useTableNoteLinking>;
  function Probe() { linking = useTableNoteLinking(input); return null; }
  const listener = vi.fn();
  window.addEventListener('flowix:request-delete-memo', listener);
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    act(() => linking.requestDeleteTableRows([draft, first, second], () => table));
    expect(listener).toHaveBeenCalledOnce();
    expect(save).not.toHaveBeenCalled();
    const { detail } = listener.mock.calls[0][0] as CustomEvent<NoteDeleteBatchRequest>;
    expect(detail).toMatchObject({
      kind: 'note-delete-batch', notebookId: 'nb', rowCount: 3, relativePaths: ['notes/first.md', 'notes/second.md'],
    });
    await act(async () => { expect(await detail.removeDrafts?.()).toBe(true); });
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      dataset: expect.objectContaining({ records: expect.objectContaining({ include: [keep, first, second] }) }),
    }), false, 1);
  } finally {
    window.removeEventListener('flowix:request-delete-memo', listener);
    act(() => root.unmount());
  }
});
