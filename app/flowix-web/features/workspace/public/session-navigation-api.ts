export {
  getWorkspaceSessionNavigation, navigateWorkspaceSession, navigateWorkspaceHost,
  subscribeWorkspaceSessionNavigation,
} from '../use-cases/session-navigation';
export type { SessionNavigationState, SessionNavigationEntry } from '../model/session-navigation';

import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { getWorkspaceSessionNavigation, navigateWorkspaceSession, subscribeWorkspaceSessionNavigation } from '../use-cases/session-navigation';
import type { WorkspaceSessionReference } from '../model/workspace-session';
import type { SessionNavigationEntry } from '../model/session-navigation';
import { sessionTargetKey } from '../model/session-target-key';
import { navigableSessionEntries } from '../model/session-navigation';
import { sessionTargetPaths } from '../model/session-target';

export function historyEntryLocation({ target }: SessionNavigationEntry): string | null {
  if (target.kind === 'web') return target.url;
  return sessionTargetPaths(target)[0] ?? (target.kind === 'collection-reference' ? target.relativePathHint ?? null : null);
}

export function useWorkspaceSessionHistory(sessionId: WorkspaceSessionReference) {
  const navigation = useSyncExternalStore(
    subscribeWorkspaceSessionNavigation, () => getWorkspaceSessionNavigation(sessionId),
  );
  const { current, backStack, forwardStack } = navigation;
  const currentKey = current ? sessionTargetKey(current.target) : null;
  return useMemo(() => ({
    back: navigableSessionEntries(backStack, currentKey).reverse(),
    forward: navigableSessionEntries(forwardStack, currentKey).reverse(),
  }), [currentKey, backStack, forwardStack]);
}

export function useWorkspaceSessionNavigation(sessionId: WorkspaceSessionReference) {
  const availability = useSyncExternalStore(subscribeWorkspaceSessionNavigation, () => {
    const state = getWorkspaceSessionNavigation(sessionId);
    const currentKey = state.current ? sessionTargetKey(state.current.target) : null;
    return (navigableSessionEntries(state.backStack, currentKey).length ? 1 : 0)
      | (navigableSessionEntries(state.forwardStack, currentKey).length ? 2 : 0);
  });
  const back = useCallback(() => navigateWorkspaceSession(sessionId, 'back'), [sessionId]);
  const forward = useCallback(() => navigateWorkspaceSession(sessionId, 'forward'), [sessionId]);
  return { canNavigateBack: Boolean(availability & 1), canNavigateForward: Boolean(availability & 2), back, forward };
}
