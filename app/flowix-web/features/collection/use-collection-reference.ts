import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { canonicalDirectoryPath } from '@/lib/path';
import type { CollectionType } from './model';
import {
  readCollectionReference,
  subscribeCollectionReference,
  type CollectionReferenceSnapshot,
  type CollectionReferenceTarget,
} from './collection-reference-store';

const IDLE: CollectionReferenceSnapshot = { item: null, content: null, fileIdentity: undefined, error: null };

/**
 * An embedded reference resolves its ID; serialized paths are hints only.
 *
 * 解析本身在 collection-reference-store 里按文档共享：同一集合的多个嵌入引用
 * 共用一次 resolve + read、一份事件订阅。这里只负责订阅与读取快照。
 */
export function useCollectionReference(
  notebook: { id: string; path: string } | undefined,
  collectionId: string | null,
  type: CollectionType,
  viewId: string | null = null,
  enabled = true,
) {
  const root = notebook ? canonicalDirectoryPath(notebook.path) : null;
  const active = enabled && Boolean(notebook) && Boolean(root) && Boolean(collectionId);
  const key = JSON.stringify([notebook?.id, root, collectionId, type, viewId]);

  const target = useMemo<CollectionReferenceTarget | null>(() => (
    active && notebook && root && collectionId
      ? { notebookId: notebook.id, root, collectionId, type, viewId }
      : null
    // key 收敛了所有参与解析的输入，比对 key 比逐项比对更不容易漏字段
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [key, active]);

  const subscribe = useCallback((onChange: () => void) => (
    target ? subscribeCollectionReference(target, onChange) : () => {}
  ), [target]);

  const getSnapshot = useCallback(() => (
    target ? readCollectionReference(target) : IDLE
  ), [target]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
