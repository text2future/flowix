import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTableDocument, serializeTableDocument } from '@features/multidimensional-table/model';

const mocks = vi.hoisted(() => ({
  resolve: vi.fn(),
  read: vi.fn(),
  subscriptions: [] as Array<{ name: string; handler: (payload: unknown) => void }>,
}));

vi.mock('@platform/tauri/client', async (importOriginal) => ({
  ...await importOriginal<typeof import('@platform/tauri/client')>(),
  collections: { resolve: mocks.resolve }, externalDocuments: { read: mocks.read },
}));
vi.mock('@platform/tauri/event-bus', () => ({
  subscribe: (name: string, handler: (payload: unknown) => void) => {
    mocks.subscriptions.push({ name, handler });
    return () => {};
  },
}));

import { useCollectionReference } from './use-collection-reference';
import { clearCollectionReferenceCache } from './collection-reference-store';

beforeEach(() => {
  mocks.subscriptions.length = 0;
  mocks.resolve.mockReset();
  mocks.read.mockReset();
  clearCollectionReferenceCache();
});

const mounted: Root[] = [];
afterEach(() => {
  for (const root of mounted.splice(0)) act(() => root.unmount());
});

function mount(element: ReactElement) {
  const root = createRoot(document.createElement('div'));
  mounted.push(root);
  act(() => root.render(element));
  return root;
}

/** 一次保存会连发多条事件；这里的 handler 就是每个条目挂在事件总线上的那一个。 */
const fireCollectionChanged = async (payload: Record<string, unknown>) => {
  const handlers = mocks.subscriptions.filter((entry) => entry.name === 'collection-changed');
  await act(async () => {
    for (const { handler } of handlers) handler(payload);
    await Promise.resolve();
    await Promise.resolve();
  });
};

it('loads an embedded table with a deleted view, while still rejecting a changed collection identity', async () => {
  const table = createTableDocument();
  mocks.resolve.mockResolvedValue({ relativePath: 'table.table.yaml', parseState: 'valid', collectionType: 'table', indexSequence: 1 });
  mocks.read.mockResolvedValue(serializeTableDocument(table));
  let reference!: ReturnType<typeof useCollectionReference>;
  function Probe({ viewId }: { viewId: string }) {
    reference = useCollectionReference({ id: 'book', path: '/book' }, table.collection.id, 'table', viewId);
    return null;
  }
  const root = mount(<Probe viewId="deleted-view" />);
  await act(async () => { await Promise.resolve(); });
  await act(async () => { await Promise.resolve(); });
  expect(reference.error).toBeNull();
  expect(reference.content).toBe(serializeTableDocument(table));
  expect(reference.fileIdentity?.path).toBe('/book/table.table.yaml');
  mocks.read.mockResolvedValue(serializeTableDocument(createTableDocument()));
  await act(async () => root.render(<Probe viewId="another-deleted-view" />));
  expect(reference.error).toBe('集合身份已变化');
});

it('resolves one file once for every block that embeds the same collection', async () => {
  const table = createTableDocument();
  mocks.resolve.mockResolvedValue({ relativePath: 'table.table.yaml', parseState: 'valid', collectionType: 'table', indexSequence: 1 });
  mocks.read.mockResolvedValue(serializeTableDocument(table));

  // 快照到达后每个块会再渲染一次，所以按块号记录最后一次读到的值。
  const seen = new Map<number, ReturnType<typeof useCollectionReference>>();
  const BLOCKS = 10;
  function Block({ index }: { index: number }) {
    seen.set(index, useCollectionReference({ id: 'book', path: '/book' }, table.collection.id, 'table'));
    return null;
  }
  function Document() {
    return <>{Array.from({ length: BLOCKS }, (_, index) => <Block key={index} index={index} />)}</>;
  }

  mount(<Document />);
  await act(async () => { await Promise.resolve(); });
  expect(mocks.resolve).toHaveBeenCalledTimes(1);
  expect(mocks.read).toHaveBeenCalledTimes(1);
  // 三组领域事件，每个 key 各挂一次 —— 不是每个块一次。
  expect(mocks.subscriptions).toHaveLength(3);
  expect(seen.size).toBe(BLOCKS);
  for (const reference of seen.values()) expect(reference.content).toBe(serializeTableDocument(table));
});

it('coalesces a burst of change events into a single re-read', async () => {
  const table = createTableDocument();
  mocks.resolve.mockResolvedValue({ relativePath: 'table.table.yaml', parseState: 'valid', collectionType: 'table', indexSequence: 1 });
  mocks.read.mockResolvedValue(serializeTableDocument(table));

  const BLOCKS = 10;
  function Block() {
    useCollectionReference({ id: 'book', path: '/book' }, table.collection.id, 'table');
    return null;
  }
  function Document() {
    return <>{Array.from({ length: BLOCKS }, (_, index) => <Block key={index} />)}</>;
  }
  mount(<Document />);
  await act(async () => { await Promise.resolve(); });
  expect(mocks.read).toHaveBeenCalledTimes(1);

  await fireCollectionChanged({ notebookId: 'book', collectionId: table.collection.id });
  // 10 个块共享 1 个条目：一次文件变更只补读一次，而不是 10 次并发 refresh。
  expect(mocks.read).toHaveBeenCalledTimes(2);
  expect(mocks.resolve).toHaveBeenCalledTimes(2);
});
