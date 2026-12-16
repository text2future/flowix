import { sessionFor } from '../model/workspace-session';
import { getWorkspaceMemoState } from '@features/memo/public/workspace-api';
import { useWorkspaceSessionStore, getColumnSessionId, getColumnIdForSession } from '../store/workspace-session-store';
import { sessionTargetKey } from '../model/session-target-key';
import type { WorkspaceSessionReference } from '../model/workspace-session';
import type { WorkspaceColumnId } from '../model/surface-contract';
import type { SessionNavigationEntry } from '../model/session-navigation';

const sequences = new Map<WorkspaceSessionReference, number>();

/** Direct canonical state: there are no per-container navigation read models. */
export function getWorkspaceSessionNavigation(sessionId: WorkspaceSessionReference) {
  return sessionFor(useWorkspaceSessionStore.getState(), sessionId).navigation;
}

/** One history algorithm for both containers, with save/load delegated to Surface opening. */
export async function navigateWorkspaceSession(
  sessionId: WorkspaceSessionReference,
  direction: 'back' | 'forward',
  entryId?: string,
): Promise<boolean | null> {
  sessionId = sessionFor(useWorkspaceSessionStore.getState(), sessionId).id;
  const sequence = (sequences.get(sessionId) ?? 0) + 1;
  sequences.set(sessionId, sequence);
  const session = sessionFor(useWorkspaceSessionStore.getState(), sessionId);
  const before = session.navigation;
  const stack = direction === 'back' ? before.backStack : before.forwardStack;
  const currentKey = before.current ? sessionTargetKey(before.current.target) : null;
  let index = stack.length - 1;
  for (; index >= 0; index--) {
    const entry = stack[index];
    if (entryId === undefined ? sessionTargetKey(entry.target) !== currentKey : entry.id === entryId) break;
  }
  const next: SessionNavigationEntry | undefined = stack[index];
  if (!next || next.target.kind === 'empty') return false;
  if (entryId !== undefined && sessionTargetKey(next.target) === currentKey) return false;
  let target = next.target;
  if (target.kind === 'folder-collection' && !target.notebookPath) {
    const notebookId = target.notebookId;
    const notebook = getWorkspaceMemoState().notebooks.find((book) => book.id === notebookId);
    if (!notebook) return false;
    target = { ...target, notebookPath: notebook.path };
  }
  try {
    // Loading the renderer adapter is optional; session state itself has no renderer dependency.
    const { openWorkspaceSurface } = await import('./surface-opening');
    if (sequences.get(sessionId) !== sequence
      || getWorkspaceSessionNavigation(sessionId).transaction.requestId !== before.transaction.requestId) return null;
    const result = await openWorkspaceSurface({
      host: getColumnIdForSession(session.id), target,
      options: { history: 'skip', historyReplay: { entryId: next.id, direction, preserveCrossed: entryId !== undefined } },
    });
    if (result.status === 'cancelled') return null;
  } catch {
    return false;
  }
  return getWorkspaceSessionNavigation(sessionId).current?.id === next.id;
}

export function navigateWorkspaceHost(host: WorkspaceColumnId, direction: 'back' | 'forward') {
  return navigateWorkspaceSession(getColumnSessionId(host), direction);
}

export function subscribeWorkspaceSessionNavigation(listener: () => void) {
  return useWorkspaceSessionStore.subscribe(listener);
}
