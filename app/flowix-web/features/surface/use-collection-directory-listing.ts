import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { files, type DocTreeItem } from '@platform/tauri/client';
import { mergeNoteMetadata, noteMetadata } from '@features/memo/public/tree-metadata-api';
import { canonicalDirectoryPath, canonicalPath } from '@/lib/path';

interface Listing {
  identity: string;
  rootPath: string;
  items: DocTreeItem[];
}

/** Owns the surface's directory reads and their ordering, not watcher policy. */
export function useCollectionDirectoryListing(identity: string, rootPath: string) {
  const [listing, setListing] = useState<Listing | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const reload = useCallback(() => setRefreshToken((token) => token + 1), []);
  const readsRef = useRef(new Map<string, Promise<void>>());
  const identityRef = useRef({ identity, rootPath });
  identityRef.current = { identity, rootPath };
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    // A watcher reconciliation must follow the initial read for the same
    // directory, but must not delay reads for a different directory.
    const previous = readsRef.current.get(rootPath) ?? Promise.resolve();
    const task = previous.catch(() => {}).then(async () => {
      if (cancelled) return;
      const checkpoint = noteMetadata.checkpoint();
      const next = await files.getDirChildren(rootPath);
      if (!mountedRef.current || identityRef.current.identity !== identity
        || identityRef.current.rootPath !== rootPath) return;
      const items = next.map((item) => item.type === 'document' && item.memoMeta
        ? { ...item, memoMeta: mergeNoteMetadata(item.fullPath, item.memoMeta, checkpoint) }
        : item);
      setListing({ identity, rootPath, items });
    }).catch(() => {
      if (!cancelled) setListing({ identity, rootPath, items: [] });
    });
    readsRef.current.set(rootPath, task);
    void task.finally(() => {
      if (readsRef.current.get(rootPath) === task) readsRef.current.delete(rootPath);
    });
    return () => { cancelled = true; };
  }, [identity, refreshToken, rootPath]);

  // A renamed folder keeps its rows while their addresses are rebased.
  const items = useMemo(() => {
    if (!listing || listing.identity !== identity) return null;
    if (listing.rootPath === rootPath) return listing.items;
    const prefix = `${canonicalDirectoryPath(listing.rootPath)}/`;
    const nextPrefix = `${canonicalDirectoryPath(rootPath)}/`;
    return listing.items.map((item) => {
      const path = canonicalPath(item.fullPath);
      return { ...item, fullPath: path.startsWith(prefix) ? nextPrefix + path.slice(prefix.length) : path };
    });
  }, [identity, listing, rootPath]);
  return { items, reload };
}
