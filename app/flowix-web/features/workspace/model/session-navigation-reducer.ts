import type { WorkspaceSession } from './workspace-session';
import { sessionTargetKey } from './session-target-key';
import { SESSION_HISTORY_LIMIT } from './session-navigation';
import type { SessionSurfaceTarget } from './session-target';

export interface CommitSessionTargetOptions {
  history?: 'push' | 'skip';
  expectedRequestId?: number;
  entryId?: string;
  title?: string;
  icon?: string | null;
}

/** Both runtimes commit the same current-entry/history transaction. */
export function commitSessionTarget(
  session: WorkspaceSession,
  target: SessionSurfaceTarget,
  options: CommitSessionTargetOptions = {},
): WorkspaceSession {
  const navigation = session.navigation;
  if (options.expectedRequestId !== undefined && options.expectedRequestId !== navigation.transaction.requestId) return session;
  const previous = navigation.current;
  const targetKey = sessionTargetKey(target);
  const same = previous !== null && sessionTargetKey(previous.target) === targetKey;
  const replay = options.history === 'skip' && navigation.transaction.phase !== 'failed'
    ? navigation.transaction.historyReplay : undefined;
  let { backStack, forwardStack } = navigation;
  const requested = replay?.entryId ?? options.entryId;
  const candidateId = requested ?? (same ? previous.id : undefined);
  const historicalEntry = candidateId
    ? [...backStack, ...forwardStack].find((entry) => entry.id === candidateId)
    : undefined;
  let id = requested;
  if (options.history !== 'skip' && same) id = previous.id;
  else if (options.history !== 'skip' && historicalEntry) id = undefined;
  id ??= same ? previous.id : `surface:${crypto.randomUUID()}`;
  const retained = options.history === 'skip' && historicalEntry?.id === id ? historicalEntry : undefined;
  if (replay) {
    const isBack = replay.direction === 'back';
    const source = isBack ? backStack : forwardStack;
    const index = source.findIndex((entry) => entry.id === replay.entryId);
    if (index === -1 || same || target.kind === 'empty' || sessionTargetKey(source[index].target) !== targetKey) return session;
    const crossed = replay.preserveCrossed ? source.slice(index + 1).reverse() : [];
    const destination = isBack ? forwardStack : backStack;
    const moved = [...destination, ...(previous ? [previous] : []), ...crossed].slice(-SESSION_HISTORY_LIMIT);
    const remaining = source.slice(0, index);
    backStack = isBack ? remaining : moved;
    forwardStack = isBack ? moved : remaining;
  }
  const current = target.kind === 'empty' ? null : {
    id, target, title: retained?.title ?? options.title ?? (same ? previous.title : ''),
    icon: retained ? retained.icon : options.icon !== undefined ? options.icon : same ? previous.icon : null,
    openedAt: retained?.openedAt ?? (same ? previous.openedAt : Date.now()),
  };
  const push = options.history === 'push' && !same && current !== null;
  return { ...session, navigation: {
    current,
    backStack: push && previous ? [...backStack, previous].slice(-SESSION_HISTORY_LIMIT) : backStack,
    forwardStack: push ? [] : forwardStack,
    transaction: { ...navigation.transaction, phase: current ? 'committed' : 'idle',
      requestId: options.expectedRequestId ?? navigation.transaction.requestId + 1,
      pendingTarget: null, showBlockingLoading: false, failure: null, retryToken: null, historyReplay: undefined },
  } };
}
