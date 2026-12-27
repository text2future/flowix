import { getNotebookById } from '@features/memo/public/notebook-api';
import { createFileBrowserTarget } from '@features/workspace/public/browser-column-api';
import { joinNotebookMemoPath } from '@/lib/path';
import { toast } from '@/lib/toast';
import { describeErrorNow } from '@/lib/error-copy';
import { openSurfaceAtPosition } from '@features/workspace/public/open-surface-api';

export function todoDocumentPath(notebookId: string, itemId: string) {
  const notebook = getNotebookById(notebookId);
  if (!notebook || notebook.missing || !/^[a-z0-9]{12}$/.test(itemId)) return null;
  const path = joinNotebookMemoPath(notebook.path, `.flowx/todos/${itemId}.md`);
  return path ? { path, root: notebook.path } : null;
}

export async function openTodoItem(notebookId: string, itemId: string, index: 0 | 1): Promise<boolean> {
  try {
    const file = todoDocumentPath(notebookId, itemId);
    if (!file) throw new Error('TODO_NOT_FOUND');
    const result = await openSurfaceAtPosition({
      index,
      target: { ...createFileBrowserTarget(file.path, file.root), notebookId },
    });
    return result.status !== 'cancelled';
  } catch (error) {
    toast.error(describeErrorNow(error, 'errors.friendly.openFailed'));
    return false;
  }
}
