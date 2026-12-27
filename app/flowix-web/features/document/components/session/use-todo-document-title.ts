import { useCallback, useEffect, useSyncExternalStore } from 'react';
import {
  setTodoDocumentTitle,
  todoIdFromPath,
  todoTitleFromDocument,
  useTodoDocumentTitle,
} from '@shared/lib/todo-document';
import { getBuffer, subscribeDocumentBufferChanges } from '../../store/buffer-registry';
import type { DocumentIdentity } from '../../store/document-identity';

/**
 * Task documents keep their stable id as the file name, while the task name
 * lives in the `任务名称` frontmatter property (body is the note, empty by
 * default). Resolve that property as the document's display title so the
 * editor header never shows the id as the title, and mirror it into the shared
 * registry used by breadcrumbs and surface titles.
 */
export function useTodoDocumentTitleForEditor(identity: DocumentIdentity): string | null {
  const isTodoDocument = todoIdFromPath(identity.path) !== null;
  const subscribe = useCallback((listener: () => void) => {
    if (!isTodoDocument) return () => {};
    return subscribeDocumentBufferChanges((document) => {
      if (document.displayId === identity.displayId) listener();
    });
  }, [identity.displayId, isTodoDocument]);
  const documentTitle = useSyncExternalStore(
    subscribe,
    () => (isTodoDocument ? todoTitleFromDocument(getBuffer(identity)?.content) : null),
    () => null,
  );
  useEffect(() => {
    // A malformed/missing heading keeps the last known task name instead of
    // blanking the title back to the raw filename.
    if (isTodoDocument && documentTitle) setTodoDocumentTitle(identity.path, documentTitle);
  }, [identity.path, isTodoDocument, documentTitle]);
  const registeredTitle = useTodoDocumentTitle(identity.path);
  return isTodoDocument ? registeredTitle ?? documentTitle : null;
}
