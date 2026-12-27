import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useCollectionSummary } from './use-collection-summary';
import type { FolderCollectionSummary } from '@features/collection/public/folder-api';
import { publishLocalCollectionChange, type LocalCollectionChange } from '@features/collection/events';
import { publishCollectionContent } from '@features/collection/public/content-events-api';
const io = vi.hoisted(() => ({ read: vi.fn(), ready: false, onReady: new Set<() => void>(), events: new Set<(event: unknown) => void>() }));
vi.mock('@features/collection/public/folder-api', () => ({
  readCollectionSummary: io.read,
  // 摘要由内容直接重算（本进程写入路径）：测试里用一个可从内容读出修订号的最小实现。
  summarizeFolderCollectionSource: (content: string) => ({ collectionId: 'c1', revision: Number(content), views: [], source: content }),
}));
vi.mock('@platform/tauri/event-bus', () => ({ subscribe: (_: string, handler: (event: unknown) => void, options: { onListenerReady: () => void }) => {
  if (io.ready) queueMicrotask(options.onListenerReady);
  io.events.add(handler);
  io.onReady.add(options.onListenerReady);
  return () => { io.events.delete(handler); io.onReady.delete(options.onListenerReady); };
} }));
const summary = (revision: number) => ({ collectionId: 'c1', revision, views: [] } as unknown as FolderCollectionSummary);
let root: Root;
let node: HTMLDivElement;
function Probe({ id, path = '/book/a.index.yaml', scope = '/book', notebookId = 'book' }: {
  id: string; path?: string; scope?: string; notebookId?: string | null;
}) {
  const [snapshot] = useCollectionSummary(path, scope, notebookId);
  return <span data-id={id}>{snapshot && snapshot !== 'missing' ? snapshot.revision : String(snapshot)}</span>;
}
afterEach(async () => { await act(async () => root?.unmount()); node?.remove(); io.read.mockReset(); io.ready = false; });
async function render(children: React.ReactNode) {
  node = document.createElement('div'); root = createRoot(node);
  await act(async () => root.render(children));
}
it('two hosts share one subscription and refresh together on collection changes', async () => {
  io.read.mockResolvedValue(summary(1));
  await render(<><Probe id="main" /><Probe id="icon" scope="/book/" notebookId={null} /></>);
  expect(io.read).toHaveBeenCalledTimes(1);
  expect(io.events.size).toBe(1);
  io.read.mockResolvedValue(summary(2));
  await act(async () => { for (const handler of io.events) handler({ notebookId: 'book', collectionId: 'c1' }); });
  expect(node.textContent).toBe('22');
  await act(async () => root.unmount());
  expect(io.events.size).toBe(0);
});
it('an older read cannot overwrite the latest refresh, and unrelated events do not refresh', async () => {
  let resolveOld!: (value: FolderCollectionSummary) => void;
  io.read.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; })).mockResolvedValue(summary(3));
  await render(<Probe id="main" />);
  await act(async () => { for (const handler of io.events) handler({ notebookId: 'other', collectionId: 'c1' }); });
  expect(io.read).toHaveBeenCalledTimes(1);
  await act(async () => { for (const handler of io.events) handler({ notebookId: 'book', relativePath: 'a.index.yaml', collectionId: 'c1' }); });
  expect(node.textContent).toBe('3');
  await act(async () => resolveOld(summary(1)));
  expect(node.textContent).toBe('3');
});
it('changing collection addresses ignores a pending response from the previous address', async () => {
  let resolveOld!: (value: FolderCollectionSummary) => void;
  io.read.mockImplementationOnce(() => new Promise((resolve) => { resolveOld = resolve; })).mockResolvedValue(summary(9));
  await render(<Probe id="main" />);
  await act(async () => root.render(<Probe id="main" path="/book/b.index.yaml" />));
  await act(async () => resolveOld(summary(1)));
  expect(node.textContent).toBe('9');
});

it('keeps the loaded summary during a local rename while revalidating the new address', async () => {
  io.read.mockResolvedValue(summary(1));
  await render(<Probe id="main" />);
  let finishRead!: (value: FolderCollectionSummary) => void;
  io.read.mockImplementation(() => new Promise((resolve) => { finishRead = resolve; }));
  publishLocalCollectionChange({
    notebookId: 'book', notebookPath: '/book', previousPath: '/book/a.index.yaml',
    item: { collectionId: 'c1', relativePath: 'renamed.index.yaml' },
  } as LocalCollectionChange);
  await act(async () => root.render(<Probe id="main" path="/book/renamed.index.yaml" />));
  expect(node.textContent).toBe('1');
  await act(async () => finishRead(summary(2)));
  expect(node.textContent).toBe('2');
});

it('releases a renamed cache when its last owner closes without following the new address', async () => {
  io.read.mockResolvedValue(summary(1));
  await render(<Probe id="main" />);
  io.read.mockReturnValue(new Promise(() => {}));
  publishLocalCollectionChange({ notebookId: 'book', notebookPath: '/book', previousPath: '/book/a.index.yaml',
    item: { collectionId: 'c1', relativePath: 'unvisited.index.yaml' },
  } as LocalCollectionChange);
  await act(async () => root.render(null));
  expect(io.events.size).toBe(0);
  await act(async () => root.render(<Probe id="main" path="/book/unvisited.index.yaml" />));
  expect(node.textContent).toBe('null');
});

it('follows a desktop rename event before the local mutation response and ignores the old read', async () => {
  io.read.mockResolvedValue(summary(1));
  await render(<Probe id="main" />);
  let finishOld!: (value: FolderCollectionSummary | null) => void;
  io.read.mockImplementationOnce(() => new Promise((resolve) => { finishOld = resolve; }));
  await act(async () => { for (const handler of io.events) handler({ notebookId: 'book', collectionId: 'c1' }); });
  io.read.mockResolvedValue(summary(2));
  await act(async () => { for (const handler of io.events) handler({ notebookId: 'book', collectionId: 'c1', relativePath: 'desktop-renamed.index.yaml', revision: 2 }); });
  expect(io.read.mock.lastCall).toEqual(['/book/desktop-renamed.index.yaml', '/book']);
  await act(async () => finishOld(null));
  expect(node.textContent).toBe('2');
  const reads = io.read.mock.calls.length;
  await act(async () => { for (const handler of io.events) handler({ notebookId: 'book', collectionId: 'c1', relativePath: 'a.index.yaml', revision: 1 }); });
  expect(io.read).toHaveBeenCalledTimes(reads);
  await act(async () => root.render(<Probe id="main" path="/book/desktop-renamed.index.yaml" />));
  expect(node.textContent).toBe('2');
});

it('follows a local write broadcast without reading the file again', async () => {
  io.read.mockResolvedValue(summary(1));
  await render(<Probe id="main" />);
  expect(node.textContent).toBe('1');
  await act(async () => publishCollectionContent({ indexPath: '/book/a.index.yaml', notebookPath: '/book', content: '4' }));
  expect(node.textContent).toBe('4');
  expect(io.read).toHaveBeenCalledTimes(1);
});

it('ignores broadcasts for another collection file', async () => {
  io.read.mockResolvedValue(summary(1));
  await render(<Probe id="main" />);
  await act(async () => publishCollectionContent({ indexPath: '/book/b.index.yaml', notebookPath: '/book', content: '5' }));
  expect(node.textContent).toBe('1');
});

it('reads only once when the event listener is already connected', async () => {
  io.ready = true;
  io.read.mockResolvedValue(summary(1));
  await render(<Probe id="main" />);
  expect(io.read).toHaveBeenCalledTimes(1);
  expect(node.textContent).toBe('1');
});

it('uses the registered notebook for ambiguous events while both consumers are mounted', async () => {
  io.read.mockResolvedValue(summary(1));
  await render(<><Probe id="icon" notebookId={null} /><Probe id="main" /></>);
  await act(async () => { for (const handler of io.events) handler({
    notebookId: 'other', collectionId: 'c1', relativePath: 'renamed.index.yaml',
  }); });
  expect(io.read).toHaveBeenCalledTimes(1);
  await act(async () => root.render(<Probe id="icon" notebookId={null} />));
  await act(async () => { for (const handler of io.events) handler({
    notebookId: 'other', collectionId: 'c1', relativePath: 'renamed.index.yaml',
  }); });
  expect(io.read).toHaveBeenCalledTimes(1);
  await act(async () => { for (const handler of io.events) handler({
    notebookId: 'book', notebookPath: '/book/', collectionId: 'c1',
    previousRelativePath: 'a.index.yaml', relativePath: 'renamed.index.yaml', revision: 2,
  }); });
  expect(io.read.mock.lastCall).toEqual(['/book/renamed.index.yaml', '/book']);
});

it('keeps independently authorized scopes separate', async () => {
  io.read.mockResolvedValue(summary(1));
  await render(<><Probe id="icon" notebookId={null} scope="/other" /><Probe id="main" /></>);
  expect(io.read).toHaveBeenCalledTimes(2);
  await act(async () => publishCollectionContent({
    indexPath: '/book/a.index.yaml', notebookPath: '/book', content: '4',
  }));
  expect(node.querySelector('[data-id="icon"]')?.textContent).toBe('1');
  expect(node.querySelector('[data-id="main"]')?.textContent).toBe('4');
});

it('refreshes once per shared address when the desktop listener recovers', async () => {
  io.ready = true;
  io.read.mockResolvedValue(summary(1));
  await render(<><Probe id="icon" notebookId={null} /><Probe id="main" /></>);
  io.read.mockResolvedValue(summary(8));
  await act(async () => { for (const ready of io.onReady) ready(); });
  expect(io.read).toHaveBeenCalledTimes(2);
  expect(node.textContent).toBe('88');
});

it('does not replace a live destination read with the old address snapshot', async () => {
  let finishDestination!: (value: FolderCollectionSummary) => void;
  io.read.mockImplementationOnce(async () => summary(1))
    .mockImplementationOnce(() => new Promise((resolve) => { finishDestination = resolve; }))
    .mockResolvedValue(summary(2));
  await render(<><Probe id="main" /><Probe id="destination" path="/book/moved.index.yaml" /></>);
  await act(async () => publishLocalCollectionChange({
    notebookId: 'book', notebookPath: '/book', previousPath: '/book/a.index.yaml',
    item: { collectionId: 'c1', relativePath: 'moved.index.yaml', revision: 2 },
  } as LocalCollectionChange));
  expect(node.querySelector('[data-id="destination"]')?.textContent).toBe('null');
  await act(async () => finishDestination(summary(2)));
  expect(node.textContent).toBe('22');
});
