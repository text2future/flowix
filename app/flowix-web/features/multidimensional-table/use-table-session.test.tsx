// 测试要直接注入 store 状态，所以刻意绕开 facade 走 store 本体。
import { usePropertyPresetStore } from '@features/properties/property-preset-store';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { addCalendarDateView, createTableDocument, serializeTableDocument } from './model';
import { publishCollectionContent } from '@features/collection/public/content-events-api';

const mocks = vi.hoisted(() => ({ read: vi.fn(), write: vi.fn() }));
vi.mock('@platform/tauri/client', () => ({
  externalDocuments: { read: mocks.read, write: mocks.write },
  notes: { list: vi.fn(async () => []) },
}));
vi.mock('@platform/tauri/event-bus', () => ({ subscribe: () => () => {} }));
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn() } }));
vi.mock('./parse-table-document', async () => {
  const { parseTableDocument } = await import('./model');
  return { parseTableDocumentAsync: async (source: string) => parseTableDocument(source) };
});
import { useTableSession } from './use-table-session';
import { toast } from '@/lib/toast';
beforeEach(() => usePropertyPresetStore.setState({ loaded: true, registry: { fields: [] } }));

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
