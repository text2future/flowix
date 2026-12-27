import { todosPageUrl } from '@shared/lib/todos-page-url';
import { toast } from '@/lib/toast';
import { describeErrorNow } from '@/lib/error-copy';
import { openSurfaceAtPosition, type WorkspaceNavigationSource } from '@features/workspace/public/open-surface-api';

export async function openTodos(notebookId: string, source?: WorkspaceNavigationSource): Promise<boolean> {
  try {
    const result = await openSurfaceAtPosition({
      index: 0,
      source,
      target: { kind: 'web', url: todosPageUrl(notebookId) },
    });
    return result.status !== 'cancelled';
  } catch (error) {
    toast.error(describeErrorNow(error, 'errors.friendly.openFailed'));
    return false;
  }
}
