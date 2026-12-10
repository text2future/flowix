import { useCallback, useEffect, useMemo, useReducer } from 'react';
import { files } from '@platform/tauri/client';
import { joinNotebookMemoPath } from '@/lib/path';
import { TableImageLoader, TABLE_IMAGE_MAX_CHARACTERS, type TableImageStatus } from './table-image-loader';

export interface TableImageReference { key: string; path: string }

const EMPTY_IMAGE_URLS: Record<string, string | null> = Object.freeze({});

export function useTableImages(references: TableImageReference[], notebookPath: string | null, generation: number) {
  const [revision, refresh] = useReducer((value: number) => value + 1, 0);
  // Reloading a table or changing notebooks starts a fresh cache.
  const loader = useMemo(() => new TableImageLoader(
    async (path) => {
      // Keep animated and vector files in their original form. Raster previews
      // bound the common case before the data URL reaches the session cache.
      if (/\.(gif|svg)(?:[?#]|$)/i.test(path)) {
        const original = await files.readImage(path, notebookPath ?? undefined);
        if (!original || original.length <= TABLE_IMAGE_MAX_CHARACTERS) return original;
        // An oversized animation may still have a usable static preview.
        return await files.readImagePreview(path, notebookPath ?? undefined, 640).catch(() => null) ?? original;
      }
      return await files.readImagePreview(path, notebookPath ?? undefined, 640).catch(() => null)
        ?? files.readImage(path, notebookPath ?? undefined);
    }, refresh,
    // A table reload must discard the old image cache even if the path is unchanged.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ), [notebookPath, generation]);
  const resolved = useMemo(() => references.map(({ key, path }) => ({
    key, path: notebookPath ? joinNotebookMemoPath(notebookPath, path) : path,
  })), [references, notebookPath]);

  useEffect(() => {
    const changed = loader.setPaths(resolved.flatMap(({ path }) => path ? [path] : []));
    // setPaths may defer images beyond the entry budget without starting a read.
    if (changed && resolved.length) refresh();
  }, [loader, resolved]);
  useEffect(() => () => { loader.setPaths([]); }, [loader]);

  const retry = useCallback((path: string) => {
    const fullPath = notebookPath ? joinNotebookMemoPath(notebookPath, path) : path;
    if (fullPath) loader.retry(fullPath);
  }, [loader, notebookPath]);
  const urls = useMemo(() => resolved.length === 0 ? EMPTY_IMAGE_URLS : Object.fromEntries(resolved.map(({ key, path }) => [
    key, path ? loader.get(path) ?? null : null,
  // Image completion mutates the loader cache and increments revision.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ])), [loader, resolved, revision]);
  const statuses = useMemo<Record<string, TableImageStatus>>(() => Object.fromEntries(resolved.map(({ key, path }) => [
    key, path ? loader.status(path) : 'failed',
  // Image completion mutates the loader cache and increments revision.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  ])), [loader, resolved, revision]);
  return { urls, statuses, retry };
}
