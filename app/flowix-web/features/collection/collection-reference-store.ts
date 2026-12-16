import { collectionFileKind } from '@/lib/collection-file-kind';
import { collections, externalDocuments, type CollectionChangedEvent, type CollectionIndexItem } from '@platform/tauri/client';
import { subscribe } from '@platform/tauri/event-bus';
import { subscribeNotebookChanges } from '@platform/tauri/notebook-change-events';
import { bindCollectionDisplayPath, ensureCollectionDisplay, pinCollectionDisplay } from '@/lib/collection-display-registry';
import type { FileDisplayIdentity } from '@/lib/file-display-registry';
import { parseCollectionDocumentV2, type CollectionType } from './model';

/**
 * 嵌入引用的文档级解析缓存。
 *
 * 一篇笔记里可以同时嵌十来个表格 / 媒体库引用，它们此前各自 `resolve` → `read`
 * 两次串行 IPC，各自挂三组事件订阅。同一份文件被读 N 次，一次保存又触发 N 个
 * 并发 refresh —— 互相之间没有任何合并。
 *
 * 这里把「一次解析」变成按 key 共享的条目：
 *   - 首个子者负责 `resolve` + `read`，其余直接复用同一份快照（1 次 IPC）；
 *   - 三组事件订阅每个 key 只挂一份，释放到 0 时才拆；
 *   - 同一轮事件（一次保存会连发多条）在微任务里合并成 1 次 refresh；
 *   - 进行中的请求单飞，期间来的变更只打标记，结束后补一次。
 *
 * 刻意不保留「已卸载但缓存着」的条目：NodeView 是常驻的，真正的并发来自同时
 * 挂载的多个引用；卸载即释放能让文件变更后的失效问题不存在。
 */

export interface CollectionReferenceSnapshot {
  item: CollectionIndexItem | null;
  content: string | null;
  fileIdentity: FileDisplayIdentity | undefined;
  error: string | null;
}

export interface CollectionReferenceTarget {
  notebookId: string;
  /** 已规范化的笔记根目录，拼相对路径时直接用。 */
  root: string;
  collectionId: string;
  type: CollectionType;
  viewId: string | null;
}

const EMPTY: CollectionReferenceSnapshot = { item: null, content: null, fileIdentity: undefined, error: null };

interface Entry {
  key: string;
  target: CollectionReferenceTarget;
  snapshot: CollectionReferenceSnapshot;
  listeners: Set<() => void>;
  refs: number;
  displayId: string | null;
  releaseDisplay: (() => void) | null;
  teardown: Array<() => void>;
  inflight: Promise<void> | null;
  /** 请求飞行期间又收到变更：结束后补跑一次。 */
  stale: boolean;
  /** 同一轮变更已排进微任务队列。 */
  queued: boolean;
  disposed: boolean;
}

const entries = new Map<string, Entry>();

export function collectionReferenceKey(target: CollectionReferenceTarget): string {
  return JSON.stringify([target.notebookId, target.root, target.collectionId, target.type, target.viewId]);
}

const matches = (event: { notebookId: string; collectionId?: string }, target: CollectionReferenceTarget) => (
  event.notebookId === target.notebookId
  && (!event.collectionId || event.collectionId === target.collectionId)
);

const IDENTITY_ERROR = '集合身份冲突或格式暂不可用';
const CHANGED_ERROR = '集合身份已变化';
const MISSING_VIEW_ERROR = '此集合视图已不存在';

function notify(entry: Entry): void {
  for (const listener of [...entry.listeners]) listener();
}

const sameIdentity = (a: FileDisplayIdentity | undefined, b: FileDisplayIdentity | undefined) => (
  a === b || (!!a && !!b && a.path === b.path && a.displayId === b.displayId)
);

function commit(entry: Entry, next: CollectionReferenceSnapshot): void {
  const previous = entry.snapshot;
  // 内容没变就不要换快照对象：useSyncExternalStore 依赖引用相等来跳过渲染，
  // 一次与上次完全相同的 refresh 不该让 N 个 NodeView 各重画一次。
  if (
    previous.content === next.content
    && previous.error === next.error
    && sameIdentity(previous.fileIdentity, next.fileIdentity)
    && (previous.item === null) === (next.item === null)
  ) return;
  entry.snapshot = next;
  notify(entry);
}

async function load(entry: Entry): Promise<void> {
  if (entry.disposed) return;
  if (entry.inflight) {
    // 单飞：同一文件的并发变更不再各自开一轮 IPC。
    entry.stale = true;
    return entry.inflight;
  }
  const { target } = entry;
  const task = (async () => {
    try {
      const item = await collections.resolve(target.notebookId, target.collectionId);
      if (entry.disposed) return;
      if (item.identityConflict || item.parseState !== 'valid' || item.collectionType !== target.type) throw new Error(IDENTITY_ERROR);
      const path = `${target.root}/${item.relativePath}`;
      const content = await externalDocuments.read(path, target.root);
      if (entry.disposed) return;
      const envelope = parseCollectionDocumentV2(content);
      if (envelope.collection.id !== target.collectionId || envelope.collection.type !== target.type) throw new Error(CHANGED_ERROR);
      // A stale table reference still opens; its selection policy applies the file/first-view fallback.
      if (target.viewId && target.type !== 'table') {
        const views = envelope.payload.views.items as Array<{ id: string }>;
        if (!views.some((view) => view.id === target.viewId)) throw new Error(MISSING_VIEW_ERROR);
      }
      if (entry.displayId && !bindCollectionDisplayPath(entry.displayId, path, item.indexSequence)) {
        // 展示路径绑到了更旧的序列，下一轮读到更新版本再绑。
        entry.stale = true;
        return;
      }
      commit(entry, {
        item,
        content,
        fileIdentity: entry.displayId ? { path, displayId: entry.displayId } : undefined,
        error: null,
      });
    } catch (error) {
      if (entry.disposed) return;
      commit(entry, { item: null, content: null, fileIdentity: undefined, error: error instanceof Error ? error.message : String(error) });
    }
  })();
  entry.inflight = task;
  try {
    await task;
  } finally {
    if (entry.inflight === task) entry.inflight = null;
    if (entry.stale && !entry.disposed) {
      entry.stale = false;
      void load(entry);
    }
  }
}

/** 同一轮事件里的 N 次变更合并成一次解析。 */
function scheduleRefresh(entry: Entry): void {
  if (entry.disposed || entry.queued) return;
  entry.queued = true;
  queueMicrotask(() => {
    entry.queued = false;
    if (entry.disposed) return;
    void load(entry);
  });
}

function subscribeEvents(entry: Entry): Array<() => void> {
  const { target } = entry;
  const stopCollection = subscribe<CollectionChangedEvent>('collection-changed', (event) => {
    if (matches(event, target) || (event.notebookId === target.notebookId && Boolean(event.directoryMove))) scheduleRefresh(entry);
  });
  const stopPath = subscribeNotebookChanges((event) => {
    const collectionMutation = event.changeId?.startsWith(`collection:${target.notebookId}:`);
    if (
      !collectionMutation
      && matches(event, target)
      && ((event.kind === 'path-moved' && event.directory) || !event.relativePath || collectionFileKind(event.relativePath))
    ) scheduleRefresh(entry);
  });
  const stopCatalog = subscribe<{ notebookId: string; operationId?: string }>('file-management-changed', (event) => {
    if (!event.operationId && matches(event, target)) scheduleRefresh(entry);
  });
  return [stopCollection, stopPath, stopCatalog];
}

function ensureEntry(target: CollectionReferenceTarget): Entry {
  const key = collectionReferenceKey(target);
  const existing = entries.get(key);
  if (existing) return existing;
  const display = ensureCollectionDisplay({ notebookId: target.notebookId, collectionId: target.collectionId, viewId: target.viewId });
  const entry: Entry = {
    key,
    target,
    snapshot: EMPTY,
    listeners: new Set(),
    refs: 0,
    displayId: display.displayId,
    releaseDisplay: pinCollectionDisplay(display.displayId),
    teardown: [],
    inflight: null,
    stale: false,
    queued: false,
    disposed: false,
  };
  entries.set(key, entry);
  entry.teardown = subscribeEvents(entry);
  scheduleRefresh(entry);
  return entry;
}

function dispose(entry: Entry): void {
  entry.disposed = true;
  for (const stop of entry.teardown) stop();
  entry.teardown = [];
  entry.listeners.clear();
  entry.releaseDisplay?.();
  entry.releaseDisplay = null;
  if (entries.get(entry.key) === entry) entries.delete(entry.key);
}

/** 读取当前快照；条目尚未创建或已释放时返回共享的空快照。 */
export function readCollectionReference(target: CollectionReferenceTarget): CollectionReferenceSnapshot {
  return entries.get(collectionReferenceKey(target))?.snapshot ?? EMPTY;
}

/**
 * 订阅一个引用。首个子者建立解析与事件订阅，最后一个退订者释放。
 * 返回的退订函数只能调用一次，重复调用不会重复扣减引用计数。
 */
export function subscribeCollectionReference(target: CollectionReferenceTarget, onChange: () => void): () => void {
  const entry = ensureEntry(target);
  entry.refs += 1;
  entry.listeners.add(onChange);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    entry.listeners.delete(onChange);
    entry.refs -= 1;
    if (entry.refs <= 0) dispose(entry);
  };
}

/** 仅供测试与 HMR：丢弃所有条目。生产路径靠引用计数自然回收。 */
export function clearCollectionReferenceCache(): void {
  for (const entry of [...entries.values()]) dispose(entry);
}
