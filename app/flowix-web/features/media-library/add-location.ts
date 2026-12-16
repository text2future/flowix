import { resolveCollectionSaveDirectory } from '@features/collection/public/folder-api';
import type { MediaLibraryDocument } from './model';

/** Null selects the notebook's resource folder, including first-upload directory creation. */
export function resolveMediaLibraryAddDirectory({ filePath, notebookPath, document }: {
  filePath: string;
  notebookPath: string;
  document: MediaLibraryDocument;
}): string | null {
  return resolveCollectionSaveDirectory({
    filePath, notebookPath, placement: document.collection.placement, source: document.dataset.source,
    filter: document.dataset.filter, defaultDirectory: null,
  });
}
