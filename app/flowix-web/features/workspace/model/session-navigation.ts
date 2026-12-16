import type { SessionSurfaceTarget } from './session-target';
import type { WorkspaceSurfaceOpenTarget } from './surface-target';
import { sessionTargetKey } from './session-target-key';

export interface SessionNavigationEntry {
  /** Stable within the runtime's retained history. */
  id: string;
  target: WorkspaceSurfaceOpenTarget;
  title: string;
  icon: string | null;
  openedAt: number;
}

export interface SessionNavigationState {
  current: SessionCurrentEntry | null;
  backStack: SessionNavigationEntry[];
  forwardStack: SessionNavigationEntry[];
  transaction: SessionNavigationTransaction;
}

/** Entries pointing at the active content cannot be reached by navigation. */
export function navigableSessionEntries(stack: SessionNavigationEntry[], currentKey: string | null) {
  return stack.filter((entry) => entry.target.kind !== 'empty' && sessionTargetKey(entry.target) !== currentKey);
}

export type SessionCurrentEntry = Omit<SessionNavigationEntry, 'target'> & {
  target: SessionSurfaceTarget;
};
export type SessionNavigationPhase = 'idle' | 'preparing' | 'loading' | 'committed' | 'failed';
export interface SessionHistoryReplay {
  entryId: string;
  direction: 'back' | 'forward';
  preserveCrossed: boolean;
}
export interface SessionNavigationFailure {
  code: 'navigation-failed' | 'navigation-stale' | 'navigation-save-blocked';
  message: string;
  requestId: number;
  retryToken: string | null;
}
export interface SessionNavigationTransaction {
  phase: SessionNavigationPhase;
  showBlockingLoading: boolean;
  requestId: number;
  pendingTarget: SessionSurfaceTarget | null;
  previousTarget: SessionSurfaceTarget | null;
  failure: SessionNavigationFailure | null;
  retryToken: string | null;
  historyReplay?: SessionHistoryReplay;
}

export function emptySessionTransaction(): SessionNavigationTransaction {
  return { phase: 'idle', showBlockingLoading: false, requestId: 0, pendingTarget: null,
    previousTarget: null, failure: null, retryToken: null };
}

export { SESSION_HISTORY_LIMIT } from './session-limits';
