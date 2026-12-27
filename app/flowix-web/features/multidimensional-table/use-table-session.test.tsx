// 测试要直接注入 store 状态，所以刻意绕开 facade 走 store 本体。
import { usePropertyPresetStore } from '@features/properties/property-preset-store';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { addCalendarDateView, createTableDocument, parseTableDocument, serializeTableDocument } from './model';
import { parseHybridCollection } from '@features/collection/public/hybrid-api';
import hybridSource from '../../../fixtures/collections/hybrid-folder.yaml?raw';
import { publishCollectionContent } from '@features/collection/public/content-events-api';
import { publishNotebookPathMove, publishNotebookQueryInvalidated } from '@platform/tauri/notebook-change-events';

const mocks = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn(), resolveLocation: vi.fn(), list: vi.fn(async () => [] as Array<{ relativePath: string; title: string }>), getIndexed: vi.fn(), listeners: new Set<(payload: { notebookId: string; relativePath?: string; deleted?: boolean; batchMember?: boolean }) => void>(), recover: vi.fn(async () => [] as Array<{ oldPath: string; newPath: string }>), scan: vi.fn(async () => [] as Array<{ relativePath: string; title: string }>) }));
vi.mock('@platform/tauri/client', () => ({
  collections: { recoverNoteMoves: mocks.recover, scanNoteDirectory: mocks.scan },
  externalDocuments: { read: mocks.read, write: mocks.write },
  notes: { list: mocks.list, getIndexed: mocks.getIndexed, resolveLocation: mocks.resolveLocation },
}));
vi.mock('@platform/tauri/event-bus', () => ({ subscribe: (name: string, listener: (payload: { notebookId: string; relativePath?: string; deleted?: boolean; batchMember?: boolean }) => void) => {
  if (name !== 'flowix:path-note-changed') return () => {};
  mocks.listeners.add(listener);
  return () => { mocks.listeners.delete(listener); };
} }));
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('./parse-table-document', async () => {
  const parser = await vi.importActual<typeof import('./parse-table-document')>('./parse-table-document');
  return { ...parser, parseTableSourceAsync: vi.fn(parser.parseTableSourceAsync) };
});

it('parses an editable table once when opening without a directory change', async () => {
  const table = createSessionTable();
  const source = serializeTableDocument(table);
  mocks.read.mockResolvedValue(source);
  const { parseTableSourceAsync } = await import('./parse-table-document');
  const parse = vi.mocked(parseTableSourceAsync);
  parse.mockClear();
  let session!: ReturnType<typeof useTableSession>;
  function Probe() {
    session = useTableSession({ filePath: '/notebook/table.index.yaml', notebookPath: '/notebook', notebookId: 'nb' });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    expect(session.document?.collection.id).toBe(table.collection.id);
    expect(parse.mock.calls).toEqual([[source]]);
  } finally { act(() => root.unmount()); }
});

it('applies a path event after an in-flight full refresh and refreshes events during saving', async () => {
  mocks.read.mockResolvedValue(serializeTableDocument(createSessionTable()));
  let finishList!: (value: Array<{ relativePath: string; title: string }>) => void;
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb' }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    mocks.scan.mockImplementationOnce(() => new Promise((resolve) => { finishList = resolve; }));
    mocks.getIndexed.mockResolvedValue({ relativePath: 'a.md', title: 'new' });
    act(() => { publishNotebookQueryInvalidated('nb'); for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'a.md' }); });
    await vi.waitFor(() => expect(finishList).toBeTypeOf('function'));
    await act(async () => { finishList([{ relativePath: 'a.md', title: 'old' }]); });
    expect(session.notes[0].title).toBe('new');
    act(() => session.setSaving(true));
    mocks.scan.mockResolvedValue([{ relativePath: 'a.md', title: 'saved' }]);
    await act(async () => { for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'a.md' }); });
    await act(async () => session.setSaving(false));
    expect(session.notes[0].title).toBe('saved');
  } finally { act(() => root.unmount()); }
});
import { useTableSession } from './use-table-session';
import { toast } from '@/lib/toast';
function createSessionTable() {
  const table = createTableDocument();
  const paths = ['a.md', 'b.md', ...Array.from({ length: 200 }, (_, index) => `note-${index}.md`)];
  table.dataset.records.include = paths.map((path, index) => ({
    id: `rec_${index.toString(16).padStart(32, '0')}`,
    note_path: path,
    updated_at: '2026-01-01T00:00:00.000Z',
  }));
  return table;
}
beforeEach(() => { mocks.recover.mockReset().mockResolvedValue([]); mocks.scan.mockReset().mockResolvedValue([]); mocks.list.mockReset().mockResolvedValue([]); mocks.getIndexed.mockReset(); mocks.resolveLocation.mockReset(); usePropertyPresetStore.setState({ loaded: true, registry: { fields: [] } }); });

it('loads only collection notes and explicit legacy paths, ignoring unrelated events', async () => {
  const table = createTableDocument();
  table.dataset.records.include = [{ id: `rec_${'a'.repeat(32)}`, note_path: 'legacy.md', updated_at: '2026-01-01T00:00:00.000Z' }];
  mocks.read.mockResolvedValue(serializeTableDocument(table));
  const legacy = { relativePath: 'legacy.md', title: 'legacy' };
  mocks.scan.mockResolvedValue([legacy]);
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.index.yaml', notebookPath: '/notebook', notebookId: 'nb', editable: false }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    expect(mocks.scan).toHaveBeenCalledWith('nb', table.collection.id, ['legacy.md']);
    expect(mocks.list).not.toHaveBeenCalled();
    await act(async () => { for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'unrelated.md' }); });
    expect(mocks.getIndexed).not.toHaveBeenCalled();
    expect(session.notes).toEqual([legacy]);
    mocks.getIndexed.mockResolvedValue({ ...legacy, title: 'updated' });
    await act(async () => { for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'legacy.md' }); });
    expect(session.notes[0].title).toBe('updated');
  } finally { act(() => root.unmount()); }
});

it('scans once after all deletions in a batch and ignores the individual path events', async () => {
  const table = createTableDocument();
  const directory = `.flowix/database/${table.collection.id}`;
  const paths = [`${directory}/a.md`, `${directory}/b.md`];
  mocks.read.mockResolvedValue(serializeTableDocument(table));
  mocks.scan.mockResolvedValueOnce(paths.map((relativePath) => ({ relativePath, title: relativePath })));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.index.yaml', notebookPath: '/notebook', notebookId: 'nb', editable: false }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    expect(session.notes).toHaveLength(2);
    await act(async () => {
      for (const listener of mocks.listeners) {
        for (const relativePath of paths) listener({ notebookId: 'nb', relativePath, deleted: true, batchMember: true });
      }
    });
    expect(mocks.scan).toHaveBeenCalledOnce();
    await act(async () => {
      for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: '' });
    });
    expect(mocks.scan).toHaveBeenCalledTimes(2);
    expect(session.notes).toEqual([]);
  } finally { act(() => root.unmount()); }
});

it('reconciles changes received before the owning notebook is resolved', async () => {
  mocks.read.mockReset().mockResolvedValue(serializeTableDocument(createSessionTable()));
  let finishLocation!: (value: { notebookId: string }) => void;
  mocks.resolveLocation.mockImplementationOnce(() => new Promise((resolve) => { finishLocation = resolve; }));
  mocks.scan.mockResolvedValueOnce([]).mockResolvedValue([{ relativePath: 'a.md', title: 'new' }]);
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: null }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    act(() => { for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'a.md' }); });
    await act(async () => { finishLocation({ notebookId: 'nb' }); });
    expect(session.notes.map((note) => note.title)).toEqual(['new']);
  } finally { act(() => root.unmount()); }
});

it('keeps move recovery information received before notebook resolution', async () => {
  const table = createSessionTable();
  table.dataset.records.include = [{ id: `rec_${'a'.repeat(32)}`, note_path: 'old.md', updated_at: new Date().toISOString() }];
  mocks.read.mockReset().mockResolvedValue(serializeTableDocument(table));
  let finishLocation!: (value: { notebookId: string }) => void;
  mocks.resolveLocation.mockImplementationOnce(() => new Promise((resolve) => { finishLocation = resolve; }));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: null, editable: false }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    act(() => publishNotebookPathMove({ changeId: 'early-move', notebookId: 'nb', previousRelativePath: 'old.md', relativePath: 'new.md', directory: false }));
    await act(async () => { finishLocation({ notebookId: 'nb' }); });
    expect(session.notesLoadError).toContain('关联更新失败');
  } finally { act(() => root.unmount()); }
});

it('refreshes changes received while the initial load is in flight', async () => {
  const source = serializeTableDocument(createSessionTable());
  let finishRead!: (value: string) => void;
  mocks.read.mockReset().mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; })).mockResolvedValue(source);
  mocks.scan.mockResolvedValueOnce([]).mockResolvedValue([{ relativePath: 'a.md', title: 'new' }]);
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb' }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => { root.render(<Probe />); });
    await act(async () => { for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'a.md' }); });
    await act(async () => { finishRead(source); });
    expect(session.notes.map((note) => note.title)).toEqual(['new']);
  } finally { act(() => root.unmount()); }
});

it('rechecks the index when a save starts and finishes during a path read', async () => {
  mocks.read.mockReset().mockResolvedValue(serializeTableDocument(createSessionTable()));
  let finishRead!: (value: { relativePath: string; title: string }) => void;
  mocks.getIndexed.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb' }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    act(() => { for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'a.md' }); });
    mocks.scan.mockResolvedValue([{ relativePath: 'a.md', title: 'saved' }]);
    act(() => { session.setSaving(true); session.setSaving(false); });
    await act(async () => { finishRead({ relativePath: 'a.md', title: 'stale' }); });
    expect(session.notes.map((note) => note.title)).toEqual(['saved']);
  } finally { act(() => root.unmount()); }
});

it('applies overlapping path refreshes in event order, including repeated paths', async () => {
  mocks.read.mockResolvedValue(serializeTableDocument(createSessionTable()));
  const pending: Array<(value: { relativePath: string; title: string }) => void> = [];
  mocks.getIndexed.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb' }); return null; }
  const root = createRoot(document.createElement('div'));
  const emit = (relativePath: string) => { for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath }); };
  try {
    await act(async () => root.render(<Probe />));
    act(() => { emit('a.md'); emit('b.md'); emit('a.md'); });
    expect(mocks.getIndexed).toHaveBeenCalledTimes(1);
    await act(async () => { pending[0]({ relativePath: 'a.md', title: 'old' }); });
    await act(async () => { pending[1]({ relativePath: 'b.md', title: 'B' }); });
    await act(async () => { pending[2]({ relativePath: 'a.md', title: 'new' }); });
    expect(session.notes.map((note) => [note.relativePath, note.title])).toEqual([['a.md', 'new'], ['b.md', 'B']]);
  } finally { act(() => root.unmount()); }
});

it('converges after a burst of path changes followed by a full invalidation', async () => {
  mocks.read.mockReset().mockResolvedValue(serializeTableDocument(createSessionTable()));
  const finalNotes = Array.from({ length: 200 }, (_, index) => ({ relativePath: `note-${index}.md`, title: `updated-${index}` }));
  const byPath = new Map(finalNotes.map((note) => [note.relativePath, note]));
  mocks.scan.mockResolvedValueOnce([{ relativePath: 'deleted.md', title: 'old' }]).mockResolvedValue(finalNotes);
  let finishFirst!: (value: { relativePath: string; title: string }) => void;
  mocks.getIndexed.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
    .mockImplementation(async (_notebook: string, path: string) => byPath.get(path));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb', editable: false }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    act(() => {
      for (const note of finalNotes) for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: note.relativePath });
      publishNotebookQueryInvalidated('nb');
    });
    await act(async () => { finishFirst({ relativePath: 'note-0.md', title: 'stale' }); });
    await vi.waitFor(() => expect(session.notes).toEqual(finalNotes));
    expect(session.notesLoadError).toBeNull();
  } finally { act(() => root.unmount()); }
});

it('retries a failed path refresh with a full refresh on the next event', async () => {
  mocks.read.mockResolvedValue(serializeTableDocument(createSessionTable()));
  mocks.getIndexed.mockRejectedValueOnce(new Error('index unavailable'));
  const note = { relativePath: 'a.md', title: 'recovered' };
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb' }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => { for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'a.md' }); });
    expect(session.notesLoadError).toBeTruthy();
    mocks.scan.mockResolvedValue([note]);
    await act(async () => { for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'b.md' }); });
    expect(session.notes).toEqual([note]);
    expect(session.notesLoadError).toBeNull();
  } finally { act(() => root.unmount()); }
});

it('does not clear an initial notebook list failure with a partial path refresh', async () => {
  mocks.read.mockReset().mockResolvedValue(serializeTableDocument(createSessionTable()));
  mocks.scan.mockRejectedValue(new Error('index unavailable'));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb' }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    expect(session.notesLoadError).toBeTruthy();
    const notes = [{ relativePath: 'a.md', title: 'A' }, { relativePath: 'b.md', title: 'B' }];
    mocks.scan.mockResolvedValue(notes);
    await act(async () => { for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'a.md' }); });
    expect(session.notes).toEqual(notes);
    expect(session.notesLoadError).toBeNull();
    expect(mocks.getIndexed).not.toHaveBeenCalled();
  } finally { act(() => root.unmount()); }
});

it('retries a failed directory scan on the next path event', async () => {
  mocks.read.mockReset().mockResolvedValue(serializeTableDocument(createSessionTable()));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb' }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    mocks.scan.mockRejectedValueOnce(new Error('directory unavailable'));
    await act(async () => publishNotebookQueryInvalidated('nb'));
    expect(session.notesLoadError).toContain('无法完整读取');
    mocks.scan.mockResolvedValue([{ relativePath: 'a.md', title: 'recovered' }]);
    await act(async () => { for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'a.md' }); });
    expect(session.notes.map((note) => note.title)).toEqual(['recovered']);
    expect(session.notesLoadError).toBeNull();
  } finally { act(() => root.unmount()); }
});

it('retains previously scanned directory notes until a later scan confirms deletion', async () => {
  const table = createTableDocument();
  const note = { relativePath: `.flowix/database/${table.collection.id}/kept.md`, title: 'kept' };
  mocks.read.mockReset().mockResolvedValue(serializeTableDocument(table));
  mocks.scan.mockResolvedValueOnce([note]);
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb', editable: false }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    expect(session.notes).toEqual([note]);
    mocks.scan.mockRejectedValueOnce(new Error('temporarily unavailable'));
    await act(async () => publishNotebookQueryInvalidated('nb'));
    expect(session.notes).toEqual([note]);
    expect(session.notesLoadError).toContain('无法完整读取');
    await act(async () => publishNotebookQueryInvalidated('nb'));
    expect(session.notes).toEqual([]);
    expect(session.notesLoadError).toBeNull();
  } finally { act(() => root.unmount()); }
});

it('ignores an in-flight read and waiting events after changing sessions', async () => {
  mocks.read.mockReset().mockResolvedValue(serializeTableDocument(createSessionTable()));
  let finishRead!: (value: { relativePath: string; title: string }) => void;
  mocks.getIndexed.mockImplementationOnce(() => new Promise((resolve) => { finishRead = resolve; }));
  let session!: ReturnType<typeof useTableSession>;
  function Probe({ id }: { id: string }) { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb', expectedCollectionId: id }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe id="first" />));
    act(() => { for (const listener of mocks.listeners) { listener({ notebookId: 'nb', relativePath: 'a.md' }); listener({ notebookId: 'nb', relativePath: 'b.md' }); } });
    await act(async () => root.render(<Probe id="second" />));
    await act(async () => { finishRead({ relativePath: 'a.md', title: 'old session' }); });
    expect(session.notes).toEqual([]);
    expect(mocks.getIndexed).toHaveBeenCalledTimes(1);
  } finally { act(() => root.unmount()); }
});

it('surfaces a directory note even when the notebook index did not return it', async () => {
  const table = createTableDocument();
  mocks.read.mockResolvedValue(serializeTableDocument(table));
  const note = { relativePath: `.flowix/database/${table.collection.id}/orphan.md`, title: 'orphan' };
  mocks.scan.mockResolvedValue([note]);
  mocks.write.mockImplementationOnce(async ({ content }: { content: string }) => ({ status: 'saved', content }));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.index.yaml', notebookPath: '/notebook', notebookId: 'nb' }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    expect(session.notes).toEqual([note]);
    expect(session.document?.dataset.records.include.map((record) => record.note_path)).toEqual([note.relativePath]);
    expect(mocks.scan).toHaveBeenCalledWith('nb', table.collection.id, []);
    expect(mocks.list).not.toHaveBeenCalled();
  } finally { act(() => root.unmount()); }
});

it('does not treat a failed directory scan as confirmed missing files', async () => {
  mocks.read.mockResolvedValue(serializeTableDocument(createTableDocument()));
  mocks.scan.mockRejectedValue(new Error('permission denied'));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.index.yaml', notebookPath: '/notebook', notebookId: 'nb' }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    expect(session.notesLoadError).toContain('无法完整读取');
    expect(session.canRepairReferences).toBe(false);
    await act(async () => publishNotebookQueryInvalidated('nb'));
    expect(session.notesLoadError).toContain('无法完整读取');
  } finally { act(() => root.unmount()); }
});

it('registers unrelated notes while keeping unresolved move recovery visible', async () => {
  const table = createTableDocument();
  mocks.read.mockResolvedValue(serializeTableDocument(table));
  const relativePath = `.flowix/database/${table.collection.id}/unrelated.md`;
  mocks.scan.mockResolvedValueOnce([{ relativePath, title: 'Unrelated' }]);
  mocks.write.mockImplementationOnce(async ({ content }: { content: string }) => ({ status: 'saved', content }));
  mocks.recover.mockResolvedValue([{ oldPath: 'old.md', newPath: 'new.md' }]);
  let session!: ReturnType<typeof useTableSession>;
  function Probe() {
    session = useTableSession({ filePath: '/notebook/table.index.yaml', notebookPath: '/notebook', notebookId: 'nb' });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    expect(session.notesLoadError).toContain('old.md → new.md');
    expect(session.document?.dataset.records.include.map((record) => record.note_path)).toEqual([relativePath]);
    await act(async () => publishNotebookQueryInvalidated('nb'));
    expect(session.notesLoadError).toContain('old.md → new.md');
  } finally { act(() => root.unmount()); }
});

it('protects stale references in every open table across refreshes until repaired', async () => {
  const table = createTableDocument();
  table.dataset.records.include = [{ id: `rec_${'a'.repeat(32)}`, note_path: 'old.md', updated_at: new Date().toISOString() }];
  let content = serializeTableDocument(table);
  mocks.read.mockImplementation(async () => content);
  let first!: ReturnType<typeof useTableSession>;
  let second!: ReturnType<typeof useTableSession>;
  function Probe() {
    first = useTableSession({ filePath: '/notebook/a.table.yaml', notebookPath: '/notebook', notebookId: 'nb' });
    second = useTableSession({ filePath: '/notebook/b.table.yaml', notebookPath: '/notebook', notebookId: 'nb' });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => publishNotebookPathMove({ changeId: 'move', notebookId: 'nb', previousRelativePath: 'old.md', relativePath: 'new.md', directory: false }));
    expect(first.notesLoadError).toContain('关联更新失败');
    expect(second.notesLoadError).toContain('关联更新失败');
    await act(async () => publishNotebookQueryInvalidated('nb'));
    expect(first.notesLoadError).toContain('关联更新失败');
    await act(async () => first.load());
    expect(first.notesLoadError).toContain('关联更新失败');
    table.dataset.records.include[0].note_path = 'new.md';
    content = serializeTableDocument(table);
    await act(async () => publishNotebookQueryInvalidated('nb'));
    expect(first.notesLoadError).toBeNull();
    expect(second.notesLoadError).toBeNull();
  } finally { act(() => root.unmount()); }
});

it('rejects overlapping writes and reports a version conflict without overwriting', async () => {
  const source = serializeTableDocument(createTableDocument());
  mocks.read.mockResolvedValue(source);
  let finish!: (value: { status: 'conflict' }) => void;
  mocks.write.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  vi.mocked(toast.error).mockClear();
  let session!: ReturnType<typeof useTableSession>;
  function Probe() {
    session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb' });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    let first!: Promise<boolean>;
    act(() => { first = session.save(session.document!); });
    await act(async () => { expect(await session.save(session.document!)).toBe(false); });
    expect(toast.error).toHaveBeenCalledWith('表格正在保存，请稍后重试');
    await act(async () => { finish({ status: 'conflict' }); expect(await first).toBe(false); });
    expect(toast.error).toHaveBeenCalledWith('表格文件已被其他操作修改，正在同步最新内容');
    expect(session.saveFailed).toBe(true);
  } finally { act(() => root.unmount()); }
});

it('reports external write failures, clears them for retry, and ignores stale session failures', async () => {
  const source = serializeTableDocument(createTableDocument());
  mocks.read.mockResolvedValue(source);
  mocks.write.mockImplementation(async ({ content }: { content: string }) => ({ status: 'saved', content }));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() {
    session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb' });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    expect(session.document).toBeTruthy();
    const sequence = session.loadSequenceRef.current;
    act(() => session.setSaving(true));
    const failedFlush = session.flush();
    let completed = false;
    void failedFlush.then(() => { completed = true; });
    await Promise.resolve();
    expect(completed).toBe(false);
    act(() => session.reportSaveFailure(sequence));
    act(() => session.setSaving(true));
    expect(session.saveFailed).toBe(true);
    act(() => session.setSaving(false));
    expect(session.saveFailed).toBe(true);
    expect(session.saving).toBe(false);
    await expect(failedFlush).resolves.toBe(false);
    // 失败只报告一次：粘住会让一次写失败永久否决后续导航（用户再也切不走文档）。
    await expect(session.flush()).resolves.toBe(true);

    act(() => session.setSaving(true));
    expect(session.saveFailed).toBe(false);
    expect(session.saving).toBe(true);
    act(() => session.setSaving(false));
    await act(async () => { expect(await session.save(session.document!)).toBe(true); });
    expect(session.saveFailed).toBe(false);
    expect(session.saving).toBe(false);
    await expect(session.flush()).resolves.toBe(true);

    await act(async () => session.load());
    act(() => session.reportSaveFailure(sequence));
    expect(session.saveFailed).toBe(false);
    act(() => session.reportSaveFailure(session.loadSequenceRef.current));
    expect(session.saveFailed).toBe(true);
  } finally { act(() => root.unmount()); }
});

it('retains data and pending writes across views, but reloads for another collection', async () => {
  mocks.read.mockClear();
  mocks.read.mockResolvedValue(serializeTableDocument(createTableDocument()));
  let session!: ReturnType<typeof useTableSession>;
  function Probe({ displayId, collectionId }: { displayId: string; collectionId: string }) {
    session = useTableSession({ filePath: '/notebook/table.table.yaml', fileIdentity: { path: '/notebook/table.table.yaml', displayId }, notebookPath: '/notebook', notebookId: 'nb', expectedCollectionId: collectionId });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe displayId="table-view" collectionId="collection-a" />));
    const loaded = session.document;
    const generation = session.loadSequenceRef.current;
    act(() => session.setSaving(true));
    await act(async () => root.render(<Probe displayId="gallery-view" collectionId="collection-a" />));
    expect(session.document).toBe(loaded);
    expect(session.loadSequenceRef.current).toBe(generation);
    expect(session.saving).toBe(true);
    expect(mocks.read).toHaveBeenCalledTimes(1);
    act(() => session.reportSaveFailure(generation));
    expect(session.saveFailed).toBe(true);
    const previousFlush = session.flush();
    await act(async () => root.render(<Probe displayId="other-view" collectionId="collection-b" />));
    expect(mocks.read).toHaveBeenCalledTimes(2);
    expect(session.loadSequenceRef.current).toBeGreaterThan(generation);
    expect(session.saveFailed).toBe(false);
    await expect(previousFlush).resolves.toBe(false);
    await expect(session.flush()).resolves.toBe(true);
  } finally { act(() => root.unmount()); }
});

it('adopts a view added by another entry without waiting for a reload', async () => {
  const original = createTableDocument();
  mocks.read.mockResolvedValue(serializeTableDocument(original));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() {
    session = useTableSession({ filePath: '/notebook/collection.index.yaml', notebookPath: '/notebook', notebookId: 'nb' });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    const readsBefore = mocks.read.mock.calls.length;
    const added = addCalendarDateView(original);
    const nextSource = serializeTableDocument(added.document);

    // 外壳（tab 条「···」→ 日历）写盘后广播内容：文档立刻跟上，不重读、不等刷新。
    await act(async () => {
      publishCollectionContent({ indexPath: '/notebook/collection.index.yaml', notebookPath: '/notebook', content: nextSource });
    });

    expect(session.document?.views.items.some((view) => view.id === added.view.id)).toBe(true);
    expect(mocks.read.mock.calls.length).toBe(readsBefore);
  } finally { act(() => root.unmount()); }
});

it('preserves other domains when saving after a hybrid conversion broadcast', async () => {
  const original = parseTableDocument(hybridSource);
  const filePath = '/notebook/folder/.index.yaml';
  mocks.read.mockResolvedValue(serializeTableDocument(original));
  mocks.write.mockImplementationOnce(async ({ content }) => ({ status: 'saved', content }));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() {
    session = useTableSession({ filePath, notebookPath: '/notebook', notebookId: 'nb' });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => publishCollectionContent({ indexPath: filePath, notebookPath: '/notebook', content: hybridSource }));
    const added = addCalendarDateView(session.document!);
    await act(async () => { expect(await session.save(added.document)).toBe(true); });
    const write = mocks.write.mock.calls.at(-1)![0];
    expect(write.expectedContent).toBe(hybridSource);
    const saved = parseHybridCollection(write.content);
    const previous = parseHybridCollection(hybridSource);
    expect(saved.payload.domains.media).toEqual(previous.payload.domains.media);
    expect(saved.payload.domains.work_documents).toEqual(previous.payload.domains.work_documents);
    expect(saved.payload.views.items).toContainEqual(expect.objectContaining({ id: added.view.id, domain: 'notes' }));
  } finally { act(() => root.unmount()); }
});

it('ignores broadcasts for another collection file', async () => {
  const original = createTableDocument();
  mocks.read.mockResolvedValue(serializeTableDocument(original));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() {
    session = useTableSession({ filePath: '/notebook/collection.index.yaml', notebookPath: '/notebook', notebookId: 'nb' });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    const loaded = session.document;
    const added = addCalendarDateView(original);
    await act(async () => {
      publishCollectionContent({
        indexPath: '/notebook/other.index.yaml', notebookPath: '/notebook',
        content: serializeTableDocument(added.document),
      });
    });
    expect(session.document).toBe(loaded);
  } finally { act(() => root.unmount()); }
});

it('applies a newer external collection update after a pending save completes', async () => {
  const original = createTableDocument();
  mocks.read.mockResolvedValue(serializeTableDocument(original));
  let finish!: (value: { status: 'saved'; content: string }) => void;
  let writtenContent = '';
  mocks.write.mockImplementationOnce(({ content }: { content: string }) => {
    writtenContent = content;
    return new Promise((resolve) => { finish = resolve; });
  });
  let session!: ReturnType<typeof useTableSession>;
  function Probe() {
    session = useTableSession({ filePath: '/notebook/collection.index.yaml', notebookPath: '/notebook', notebookId: 'nb' });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    const added = addCalendarDateView(original);
    let save!: Promise<boolean>;
    act(() => { save = session.save(original); });
    await act(async () => {
      publishCollectionContent({ indexPath: '/notebook/collection.index.yaml', notebookPath: '/notebook', content: serializeTableDocument(added.document) });
    });
    expect(session.document?.views.items.some((view) => view.id === added.view.id)).toBe(false);
    await act(async () => { finish({ status: 'saved', content: writtenContent }); expect(await save).toBe(true); });
    expect(session.document?.views.items.some((view) => view.id === added.view.id)).toBe(true);
  } finally { act(() => root.unmount()); }
});

it('retries the failed write on the way out instead of asking the user to save', async () => {
  const source = serializeTableDocument(createTableDocument());
  mocks.read.mockResolvedValue(source);
  mocks.write.mockReset();
  mocks.write.mockResolvedValueOnce({ status: 'error', message: 'disk busy' });
  mocks.write.mockResolvedValue({ status: 'saved', content: source });
  let session!: ReturnType<typeof useTableSession>;
  function Probe() {
    session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb' });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => { expect(await session.save(session.document!)).toBe(false); });
    expect(session.saveFailed).toBe(true);
    // 离开时的 flush 自己补一次保存：用户点的是切换，不该被要求先手动保存。
    await act(async () => { await expect(session.flush()).resolves.toBe(true); });
    expect(mocks.write).toHaveBeenCalledTimes(2);
  } finally { act(() => root.unmount()); }
});

it('reloads from disk after a conflict instead of retrying a stale base', async () => {
  const source = serializeTableDocument(createTableDocument());
  mocks.read.mockResolvedValue(source);
  mocks.write.mockReset();
  mocks.write.mockResolvedValue({ status: 'conflict' });
  let session!: ReturnType<typeof useTableSession>;
  function Probe() {
    session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb' });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => { expect(await session.save(session.document!)).toBe(false); });
    const readsBefore = mocks.read.mock.calls.length;
    await act(async () => { await expect(session.flush()).resolves.toBe(true); });
    // 同一个旧 base 再写一次只会再冲突一遍，改成采用磁盘内容放行。
    expect(mocks.write).toHaveBeenCalledTimes(1);
    expect(mocks.read.mock.calls.length).toBeGreaterThan(readsBefore);
    expect(session.document).toBeTruthy();
  } finally { act(() => root.unmount()); }
});

it('reconciles a burst of path changes and applies an event received during the full scan', async () => {
  const table = createSessionTable();
  mocks.read.mockReset().mockResolvedValue(serializeTableDocument(table));
  mocks.scan.mockResolvedValueOnce([{ relativePath: 'a.md', title: 'initial' }]);
  let finishFirst!: (entry: { relativePath: string; title: string }) => void;
  let finishScan!: (entries: Array<{ relativePath: string; title: string }>) => void;
  mocks.getIndexed.mockImplementationOnce(() => new Promise((resolve) => { finishFirst = resolve; }))
    .mockResolvedValue({ relativePath: 'a.md', title: 'after scan' });
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: 'nb', editable: false }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    mocks.scan.mockImplementationOnce(() => new Promise((resolve) => { finishScan = resolve; }));
    act(() => {
      for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'a.md' });
      for (let i = 0; i < 70; i++) for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'a.md' });
    });
    await act(async () => { finishFirst({ relativePath: 'a.md', title: 'before scan' }); });
    await vi.waitFor(() => expect(finishScan).toBeTypeOf('function'));
    act(() => { for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: 'a.md' }); });
    await act(async () => { finishScan([{ relativePath: 'a.md', title: 'scan snapshot' }]); });
    await vi.waitFor(() => expect(session.notes[0]?.title).toBe('after scan'));
    expect(mocks.scan).toHaveBeenCalledTimes(2);
  } finally { act(() => root.unmount()); }
});

it('coalesces unresolved ordinary events while retaining the owning notebook move', async () => {
  const table = createSessionTable();
  table.dataset.records.include = [{ id: `rec_${'a'.repeat(32)}`, note_path: 'old.md', updated_at: new Date().toISOString() }];
  mocks.read.mockReset().mockResolvedValue(serializeTableDocument(table));
  let finishLocation!: (value: { notebookId: string }) => void;
  mocks.resolveLocation.mockImplementationOnce(() => new Promise((resolve) => { finishLocation = resolve; }));
  let session!: ReturnType<typeof useTableSession>;
  function Probe() { session = useTableSession({ filePath: '/notebook/table.table.yaml', notebookPath: '/notebook', notebookId: null, editable: false }); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    act(() => {
      for (let i = 0; i < 1000; i++) for (const listener of mocks.listeners) listener({ notebookId: 'nb', relativePath: `note-${i}.md` });
      publishNotebookPathMove({ changeId: 'burst-move', notebookId: 'nb', previousRelativePath: 'old.md', relativePath: 'new.md', directory: false });
      for (const listener of mocks.listeners) listener({ notebookId: 'other', relativePath: 'unrelated.md' });
    });
    await act(async () => { finishLocation({ notebookId: 'nb' }); });
    expect(session.notesLoadError).toContain('关联更新失败');
    expect(mocks.scan.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(mocks.scan.mock.calls.length).toBeLessThanOrEqual(3);
  } finally { act(() => root.unmount()); }
});

it('reuses the saved standalone envelope only for an exact write and adopts a merged revision', async () => {
  const { writeTableSessionDocument } = await import('./table-session-document');
  const { summarizeFolderCollectionSource } = await import('@features/collection/public/folder-api');
  const document = createTableDocument();
  const source = serializeTableDocument(document);
  const input = { document, source, domain: null, filePath: '/notebook/table.index.yaml', notebookPath: '/notebook' };
  mocks.write.mockImplementationOnce(async ({ content }) => ({ status: 'saved', content }));
  const exact = await writeTableSessionDocument(input);
  if (exact.status !== 'saved') throw new Error('expected saved document');
  expect(exact.envelope).toBeDefined();
  expect(summarizeFolderCollectionSource(exact.content, exact.envelope)).toEqual(summarizeFolderCollectionSource(exact.content));
  const merged = addCalendarDateView(document).document;
  mocks.write.mockResolvedValueOnce({ status: 'saved', content: serializeTableDocument(merged), merged: true });
  const changed = await writeTableSessionDocument(input);
  if (changed.status !== 'saved') throw new Error('expected merged document');
  expect(changed.envelope).toBeUndefined();
  expect(changed.document.collection.revision).toBe(merged.collection.revision);
  expect(changed.document.views.items).toHaveLength(merged.views.items.length);
});
