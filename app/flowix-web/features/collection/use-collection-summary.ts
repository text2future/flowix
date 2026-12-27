import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { canonicalDirectoryPath, canonicalPath } from '@/lib/path';
import { subscribe } from '@platform/tauri/event-bus';
import type { CollectionChangedEvent } from '@platform/tauri/client';
import { readCollectionSummary, summarizeFolderCollectionSource, type FolderCollectionSummary } from '@features/collection/public/folder-api';
import { isSameCollectionFile, subscribeCollectionContent } from './content-events';
import { subscribeLocalCollectionChanges } from './events';

type Snapshot = FolderCollectionSummary | 'missing' | null;
/** One live summary per collection address, shared by all workspace hosts. */
const entries = new Map<string, ReturnType<typeof createEntry>>();
const entryKey = (path: string, scope: string | null) =>
  JSON.stringify([canonicalPath(path), scope ? canonicalDirectoryPath(scope) : null]);

// Move the live entry so existing subscribers can follow its summary while
// navigation catches up. The mutation result includes the authoritative scope.
subscribeLocalCollectionChanges(({ notebookPath, previousPath, item }) => {
  const entry = entries.get(entryKey(previousPath, notebookPath));
  if (!entry) return;
  const snapshot = entry.getSnapshot();
  if (!snapshot || snapshot === 'missing' || snapshot.collectionId !== item.collectionId) return;
  entry.relocate(joinPath(notebookPath, item.relativePath), item.revision ?? undefined);
});

function joinPath(scope: string, relativePath: string) {
  return canonicalPath(`${scope.endsWith('/') ? scope : `${scope}/`}${relativePath}`);
}

function createEntry(path: string, scope: string | null) {
  let snapshot: Snapshot = null;
  let sequence = 0;
  let addressRevision = 0;
  const listeners = new Map<() => void, string | null>();
  let stop: (() => void) | undefined;
  let stopContent: (() => void) | undefined;
  const publish = (next: Snapshot) => {
    if (snapshot && snapshot !== 'missing' && next && next !== 'missing'
      && snapshot.collectionId === next.collectionId && next.revision < snapshot.revision) return;
    // 同一份内容必然归纳出同一份 summary：本进程内的写入会先经内容广播推一次，
    // 调用方随后又用写回结果推一次，这里挡掉第二遍（否则外壳白重渲染一次）。
    if (next && next !== 'missing' && next.source && snapshot !== 'missing' && snapshot?.source === next.source) return;
    sequence += 1;
    snapshot = next;
    if (next && next !== 'missing') addressRevision = Math.max(addressRevision, next.revision);
    for (const listener of listeners.keys()) listener();
  };
  const refresh = async () => {
    const request = ++sequence;
    if (!path || !scope) { publish('missing'); return; }
    try {
      const next = await readCollectionSummary(path, scope);
      if (request === sequence) publish(next ?? 'missing');
    } catch {
      // Keep a usable snapshot during a transient refresh failure.
      if (request === sequence && snapshot === null) publish('missing');
    }
  };
  const onDesktopChange = (event: CollectionChangedEvent) => {
    if (!scope) return;
    const eventScope = event.notebookPath ? canonicalDirectoryPath(event.notebookPath) : null;
    if (eventScope && eventScope !== canonicalDirectoryPath(scope)) return;
    const notebookIds = [...listeners.values()].filter((id) => id !== null);
    if (notebookIds.length > 0 && !notebookIds.includes(event.notebookId)) return;

    const current = snapshot && snapshot !== 'missing' ? snapshot : null;
    if (current && event.collectionId && event.collectionId !== current.collectionId) return;
    if (event.revision !== undefined && event.revision < addressRevision) return;
    const nextPath = event.relativePath ? joinPath(scope, event.relativePath) : null;
    if (!eventScope && notebookIds.length === 0 && nextPath !== canonicalPath(path)) return;

    if (nextPath && nextPath !== canonicalPath(path)) {
      // Only a scoped event with a known collection can move the live entry.
      if (!current || !event.collectionId) return;
      if (event.previousRelativePath && joinPath(scope, event.previousRelativePath) !== canonicalPath(path)) return;
      entry.relocate(nextPath, event.revision);
      return;
    }
    void refresh();
  };
  const entry = {
    getSnapshot: () => snapshot,
    publish,
    relocate(nextPath: string, revision?: number) {
      if (revision !== undefined) {
        if (revision < addressRevision) return;
        addressRevision = revision;
      }
      if (canonicalPath(path) === canonicalPath(nextPath)) return;
      const previousKey = entryKey(path, scope);
      if (entries.get(previousKey) === entry) entries.delete(previousKey);
      path = nextPath;
      const nextKey = entryKey(path, scope);
      // If another view already owns the destination, keep its snapshot and
      // any read in flight. Old-address owners follow via their current entry.
      if (!entries.has(nextKey)) entries.set(nextKey, entry);
      // Invalidate any read of the old address, then revalidate in place.
      sequence += 1;
      if (listeners.size > 0) void refresh();
    },
    subscribe(listener: () => void, notebookId: string | null) {
      const key = entryKey(path, scope);
      if (!entries.has(key)) entries.set(key, entry);
      listeners.set(listener, notebookId);
      if (listeners.size === 1) {
        // 本进程内任何入口改写这个集合文件（含表格自己保存）都会广播落盘内容：
        // 直接由内容重算 summary，省掉一次读盘，也不会漏掉被自写抑制吃掉的 watcher 事件。
        stopContent = subscribeCollectionContent((change) => {
          if (!isSameCollectionFile(change.indexPath, path)) return;
          if (scope && change.notebookPath
            && canonicalDirectoryPath(scope) !== canonicalDirectoryPath(change.notebookPath)) return;
          if (snapshot && snapshot !== 'missing' && snapshot.source === change.content) return;
          try {
            publish(summarizeFolderCollectionSource(change.content, change.envelope));
          } catch {
            void refresh();
          }
        });
        // An already connected listener reports readiness in a microtask.
        // Only fall back to an early read if registration is still pending.
        let ready = false;
        const initialSequence = sequence;
        stop = subscribe('collection-changed', onDesktopChange, {
          onListenerReady: () => { ready = true; void refresh(); },
        });
        queueMicrotask(() => { if (!ready && sequence === initialSequence && listeners.size > 0) void refresh(); });
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          stopContent?.(); stopContent = undefined;
          stop?.(); stop = undefined; sequence += 1; snapshot = null; addressRevision = 0;
          for (const [address, cached] of entries) if (cached === entry) entries.delete(address);
        }
      };
    },
  };
  return entry;
}

export function useCollectionSummary(path: string, scope: string | null, notebookId: string | null) {
  const entry = useMemo(() => {
    const key = entryKey(path, scope);
    let current = entries.get(key);
    if (!current) { current = createEntry(path, scope); entries.set(key, current); }
    return current;
  }, [path, scope]);
  const subscribeEntry = useCallback((listener: () => void) => entry.subscribe(listener, notebookId), [entry, notebookId]);
  const summary = useSyncExternalStore(subscribeEntry, entry.getSnapshot, entry.getSnapshot);
  const setSummary = useCallback((next: Exclude<Snapshot, null>) => entry.publish(next), [entry]);
  return [summary, setSummary] as const;
}
