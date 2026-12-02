import type { I18nKey } from '@/lib/i18n';

/**
 * The part of a sync status this decision needs. Declared structurally instead
 * of importing `CloudSyncStatus` so the rule stays a pure function with no
 * platform dependency — it is the only interesting logic in the status bar and
 * it should be testable without a Tauri client.
 */
export interface SyncHealthFlags {
  writable?: boolean | null;
  /** True when `writable === false` because the quota numbers said full. */
  quotaFull?: boolean | null;
  allowsDeletes?: boolean | null;
  deletionDeferred?: boolean | null;
}

/**
 * The worst thing the sync engine reported about itself, or `null` when it has
 * nothing to complain about.
 *
 * A pass that cannot publish does not fail — it finishes with every upload
 * deferred and its counters at zero, which is indistinguishable from "nothing
 * to do" unless you read the flags. `writable === false` is the quota case: the
 * control plane refused write scope, so nothing leaves the device.
 * `deletionDeferred === true` means a deletion was held back by a safety gate.
 *
 * Read-only wins because it is strictly worse: the user is not backing up at
 * all. Only an explicit `false` counts — `undefined` means this activity did
 * not produce a health report, so it is not enough evidence for a warning.
 *
 * Read-only splits in two because the causes need different explanations. The
 * server downgrades writes whenever it cannot verify usage, not only when the
 * account is full; telling a user with 6% usage to "free up space" sends them
 * hunting for bytes that do not exist. `quotaFull` is the engine's own
 * distinction between the two, from the quota numbers issued with the
 * credential.
 */
export type DegradedSync = 'readOnly' | 'usageUnverified' | 'deletesPaused';

export function degradedSyncState(statuses: Iterable<SyncHealthFlags>): DegradedSync | null {
  let deletesPaused = false;
  for (const status of statuses) {
    if (status.writable === false) {
      return status.quotaFull === true ? 'readOnly' : 'usageUnverified';
    }
    if (status.deletionDeferred === true) deletesPaused = true;
  }
  return deletesPaused ? 'deletesPaused' : null;
}

/** Tooltip heading for a degraded state. Pure so tests cover the mapping. */
export function degradedTitleKey(degraded: DegradedSync): I18nKey {
  return degraded === 'deletesPaused'
    ? 'cloudSync.deletesPaused.title'
    : 'cloudSync.readOnly.title';
}

/** Tooltip body for a degraded state: full storage and unverified usage differ. */
export function degradedBodyKey(degraded: DegradedSync): I18nKey {
  switch (degraded) {
    case 'readOnly':
      return 'cloudSync.readOnly.body';
    case 'usageUnverified':
      return 'cloudSync.readOnly.unverified.body';
    case 'deletesPaused':
      return 'cloudSync.deletesPaused.body';
  }
}

/** The part of a sync status this decision needs. See `SyncHealthFlags`. */
export interface PendingDeletionFlags {
  notebookId: string;
  massDeletionLocal?: number | null;
  massDeletionRemote?: number | null;
}

/**
 * Notebooks whose last pass held a bulk deletion back and is still waiting for
 * an answer.
 *
 * The prompt only ever renders for the notebook on screen, so a background
 * notebook can sit on a deferred batch indefinitely: its deletions are paused,
 * uploads and downloads keep working, and nothing in the UI says why half the
 * notebook stopped moving. These ids drive the badge that points at it.
 *
 * Counts only ever come from the pass that just ran (`summary_since`), so a
 * notebook drops out as soon as a later pass has nothing left to hold back.
 */
export function notebooksAwaitingDeletionDecision(
  statuses: Iterable<PendingDeletionFlags>,
): Set<string> {
  const pending = new Set<string>();
  for (const status of statuses) {
    const total = (status.massDeletionLocal ?? 0) + (status.massDeletionRemote ?? 0);
    if (total > 0) pending.add(status.notebookId);
  }
  return pending;
}

/** Show only the current notebook's status, never a stale status from another notebook. */
export function selectedNotebookSyncStatuses<T>(
  statuses: ReadonlyMap<string, T>,
  notebookId: string | null | undefined,
): T[] {
  if (!notebookId) return [];
  const status = statuses.get(notebookId);
  return status === undefined ? [] : [status];
}

/** Keep the last failure visible while an automatic retry is running. */
export function updateNotebookSyncFailures<T extends { notebookId: string; state: string; startedAt: number; lastError?: string | null }>(
  previous: ReadonlyMap<string, T>, status: T,
): ReadonlyMap<string, T> {
  const current = previous.get(status.notebookId);
  if (current && status.startedAt < current.startedAt) return previous;
  if (status.state === 'error' && status.lastError) {
    const next = new Map(previous);
    next.set(status.notebookId, status);
    return next;
  }
  if (status.state === 'success' && current) {
    const next = new Map(previous);
    next.delete(status.notebookId);
    return next;
  }
  return previous;
}

/** Keep the transfer direction visible between batches in the same sync run. */
export function stabilizeTransferPhase<T extends { runId: string; state: string; phase: string }>(previous: T | undefined, next: T): T {
  if (previous?.runId === next.runId && next.state === 'syncing'
    && (next.phase === 'transfer-idle' || next.phase === 'actions')
    && (previous.phase === 'upload' || previous.phase === 'download')) {
    return { ...next, phase: previous.phase };
  }
  return next;
}
