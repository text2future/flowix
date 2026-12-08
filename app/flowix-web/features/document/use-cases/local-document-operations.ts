import { renameCollectionAtPath } from '@features/collection/public/collection-file-api';
import { canonicalPath } from '@/lib/path';
import { perfCount, perfMark } from '@/lib/perf-probe';
import { toast } from '@/lib/toast';
import { translate } from '@/lib/i18n';
import { createLogger } from '@/lib/logger';
import { getCurrentAppLanguage } from '@features/preferences/public/runtime-api';
import { externalDocuments, type ExternalDocumentRecoverySnapshot, type OpenedExternalDocument } from '@platform/tauri/client';
import { recoveryDrafts } from '@platform/tauri/client/recovery';
import { files } from '@platform/tauri/client/desktop';
import { prepareMovedDocumentForRead, updateNoteLinksAfterMove } from '@features/memo/services/note-link-rewriter';
import { beginExternalDocumentRename, isExternalDocumentRenameInProgress } from '@features/document/store/external-document-operation';
import { recoveryDraftKeys } from '@features/document/store/recovery-draft-store';
import { beginNotebookPathRename } from '@platform/tauri/notebook-change-events';

import type { DocumentPathRequest, EditableDocumentOperations } from './editable-document-operations';

const readPerfLogger = createLogger('perf:doc-read');

function roundMs(value: number): number {
  return Math.round(value * 10) / 10;
}

/** True when the host binary predates the command being called. */
function isUnknownCommandError(error: unknown): boolean {
  const reason = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return reason.includes('not found') && reason.includes('command');
}

export interface OpenLocalDocumentRequest extends DocumentPathRequest {
  /** Recovery checkpoint keys that should ride along, in priority order. */
  recoveryKeys?: string[];
}

/** Reads an editable document plus the state the editor needs beside it. */
export interface LocalDocumentOperations extends Omit<EditableDocumentOperations, 'rename'> {
  open: (request: OpenLocalDocumentRequest) => Promise<OpenedExternalDocument>;
}

interface InFlightOpen {
  promise: Promise<OpenedExternalDocument>;
  recoveryKeys: string[];
  /**
   * Created by `prefetchDocumentOpen`: the read started before navigation
   * finished, so a settled result must stay reachable until the real open
   * arrives instead of being evicted the moment it resolves.
   */
  prefetched: boolean;
  settled: boolean;
  /** When the read was issued; only prefetches need it, to report a saving. */
  startedAt: number | null;
  /** When the read resolved, so a late consumer can tell how old the bytes are. */
  resolvedAt: number | null;
}

/**
 * Opens already in flight, so a surface that wants the same bytes joins the
 * editor's request instead of reading the file a second time. A caller may
 * only join when the pending read already carries everything it asked for —
 * an open without recovery keys must never satisfy one that needs them.
 */
const inFlightOpens = new Map<string, InFlightOpen>();

/**
 * How long an unclaimed prefetch stays parked before it is cleaned up. This is
 * housekeeping only — whether the parked bytes may still be reused is decided
 * by `PREFETCH_TRUST_MS` below, not by this window.
 */
const PREFETCH_RETENTION_MS = 2_000;

/**
 * How long a resolved prefetch is still trustworthy.
 *
 * A real open follows its prefetch by one resolve round trip and one React
 * commit — tens of milliseconds. Anything much later is an unrelated caller,
 * and a watcher reload is exactly that: replaying bytes read before an external
 * write would swallow that write until the next reload. Refusing an old entry
 * only costs a fresh read, so the window is deliberately generous but finite.
 */
const PREFETCH_TRUST_MS = 500;

function openKey(path: string, scopePath: string | null | undefined): string {
  return `${scopePath ?? ''}\u0000${path}`;
}

async function runOpen(
  path: string,
  scopePath: string | null | undefined,
  recoveryKeys: string[],
): Promise<OpenedExternalDocument> {
  const prepareStartedAt = performance.now();
  await prepareMovedDocumentForRead(path);
  const prepareMs = performance.now() - prepareStartedAt;
  const ipcStartedAt = performance.now();
  let opened: OpenedExternalDocument;
  try {
    opened = await externalDocuments.open({
      filePath: path,
      scopePath,
      recoveryKeys: recoveryKeys.length ? recoveryKeys : null,
    });
  } catch (error) {
    if (!isUnknownCommandError(error)) throw error;
    // A frontend hot reload can outrun the Rust rebuild. Degrade to the older
    // body-then-checkpoint pair rather than failing every document open.
    readPerfLogger.warn('open_document unavailable, falling back to read', { path });
    const content = await externalDocuments.read(path, scopePath);
    const snapshots: ExternalDocumentRecoverySnapshot[] = [];
    for (const key of recoveryKeys) {
      const draft = await recoveryDrafts.read<unknown>(key).catch(() => null);
      if (draft) { snapshots.push({ key, draft }); break; }
    }
    opened = { content, modifiedAtMs: null, recoveryDrafts: snapshots };
  }
  const ipcMs = performance.now() - ipcStartedAt;
  if (prepareMs >= 20 || ipcMs >= 20) {
    readPerfLogger.info('slow open', {
      path,
      prepareMs: roundMs(prepareMs),
      ipcMs: roundMs(ipcMs),
      bytes: opened.content.length,
      drafts: opened.recoveryDrafts.length,
    });
  }
  return opened;
}

/** Persistence boundary for Markdown and other editable local files. */
export const localDocumentOperations: LocalDocumentOperations = {
  read: async ({ path, scopePath }) => {
    // Split the read so slow opens attribute the cost: the move-catchup gate
    // vs the native IPC round trip (scope validation + canonicalize + read).
    const prepareStartedAt = performance.now();
    await prepareMovedDocumentForRead(path);
    const prepareMs = performance.now() - prepareStartedAt;
    const ipcStartedAt = performance.now();
    const content = await externalDocuments.read(path, scopePath);
    const ipcMs = performance.now() - ipcStartedAt;
    if (prepareMs >= 20 || ipcMs >= 20) {
      readPerfLogger.info('slow read', {
        path, prepareMs: roundMs(prepareMs), ipcMs: roundMs(ipcMs), bytes: content?.length ?? 0,
      });
    }
    return content;
  },
  /**
   * One crossing for the whole open path: body, mtime and the recovery
   * checkpoints. The move-catchup gate still runs first because a pending
   * rename changes the path this read must target.
   */
  open: async ({ path, scopePath, recoveryKeys }) => {
    const key = openKey(path, scopePath);
    const wanted = recoveryKeys ?? [];
    const pending = inFlightOpens.get(key);
    if (pending && wanted.every((wantedKey) => pending.recoveryKeys.includes(wantedKey))) {
      // A read nobody prefetched is live, so any caller may join it outright.
      if (!pending.prefetched || !pending.settled) return pending.promise;
      const { startedAt, resolvedAt } = pending;
      const age = resolvedAt === null ? Number.POSITIVE_INFINITY : performance.now() - resolvedAt;
      if (startedAt !== null && resolvedAt !== null && age <= PREFETCH_TRUST_MS) {
        // A settled prefetch may be consumed once. Callers that mount together
        // — the editor and the plugin-artifact probe — still share it because
        // they run in the same task; anything later (a watcher reload) must
        // reach the host again instead of replaying pre-edit bytes. Evicting on
        // the next task draws exactly that line.
        pending.prefetched = false;
        perfMark('open-doc:prefetch-saved', resolvedAt - startedAt, { path });
        window.setTimeout(() => {
          if (inFlightOpens.get(key) === pending) inFlightOpens.delete(key);
        }, 0);
        return pending.promise;
      }
      // Too old to stand behind: fall through and read the file again.
    }
    const entry: InFlightOpen = {
      promise: runOpen(path, scopePath, wanted),
      recoveryKeys: wanted,
      prefetched: false,
      settled: false,
      startedAt: null,
      resolvedAt: null,
    };
    inFlightOpens.set(key, entry);
    const release = () => {
      entry.settled = true;
      if (inFlightOpens.get(key) === entry) inFlightOpens.delete(key);
    };
    void entry.promise.then(release, release);
    return entry.promise;
  },
  write: async ({ path, content, expectedContent, scopePath }) => {
    const result = await externalDocuments.write({
      filePath: path,
      content,
      expectedContent,
      scopePath,
    });
    return result.status === 'saved'
      ? { status: 'saved', path: canonicalPath(result.path), content: result.content }
      : result;
  },
  delete: async ({ path, scopePath }) => {
    const deleted = await files.delete(path, scopePath ?? undefined);
    if (!deleted) throw new Error('delete_file returned false');
    return { path: canonicalPath(path) };
  },
};

/**
 * Start the body read while navigation is still running.
 *
 * A click spends a classification round trip plus a full React commit before
 * the document container's effect asks for the bytes, so the read used to be
 * strictly last in the chain even though nothing about it depends on those
 * steps. This issues the identical request ahead of time and parks it in
 * `inFlightOpens`; the real `open()` joins by (path, scope, recovery keys) and
 * resolves with no extra IPC.
 *
 * Best effort by design: a superseded click leaves one read nobody consumes,
 * which is cheaper than delaying every open by a frame.
 */
export function prefetchDocumentOpen({ path, scopePath }: {
  path: string;
  scopePath: string | null | undefined;
}): void {
  if (!path) return;
  // A/B switch for the open benchmark (`app/open-bench.ts`): measuring the
  // optimization requires being able to run the same clicks with it off, and a
  // build-time flag cannot be flipped in a running dev client. Stripped from
  // production builds along with the whole `DEV` branch.
  if (import.meta.env.DEV && (globalThis as { __flowixNoPrefetch?: boolean }).__flowixNoPrefetch) return;
  const key = openKey(path, scopePath);
  // Already reading these bytes: the real open will share that read.
  if (inFlightOpens.has(key)) return;
  // Recovery keys follow the canonical path alone, so they can be derived
  // before the file has a display identity. Both sides call the same function,
  // which is what makes the join in `open()` match exactly.
  const wanted = recoveryDraftKeys({
    kind: 'md',
    path: canonicalPath(path),
    displayId: '',
  });
  const entry: InFlightOpen = {
    promise: runOpen(path, scopePath, wanted),
    recoveryKeys: wanted,
    prefetched: true,
    settled: false,
    startedAt: performance.now(),
    resolvedAt: null,
  };
  inFlightOpens.set(key, entry);
  const retain = () => {
    entry.settled = true;
    entry.resolvedAt = performance.now();
    window.setTimeout(() => {
      if (inFlightOpens.get(key) === entry) inFlightOpens.delete(key);
    }, PREFETCH_RETENTION_MS);
  };
  const drop = () => {
    entry.settled = true;
    if (inFlightOpens.get(key) === entry) inFlightOpens.delete(key);
  };
  // Both branches settle the entry: an unconsumed read must still expire, and
  // a rejected one must not leave a poison entry behind.
  void entry.promise.then(retain, drop);
  // A count, not a duration: the prefetch has no measured span of its own, and
  // feeding `perfMark` a placeholder zero would drag the bucket's percentiles
  // to zero for every other reader of the probe.
  perfCount('open-doc:prefetch-start', 1, { path });
}

// Only the guarded rename use case below may reach the native mutation.
const renameLocalPath: EditableDocumentOperations['rename'] = async ({ path, name, scopePath, notebookId, collectionId }) => {
  if (!scopePath) throw new Error('A file scope is required to rename this document');
  if (/\.(?:(?:table|lib)\.ya?ml|index\.yaml)$/i.test(path)) {
    const title = name.replace(/\.(?:(?:table|lib)\.ya?ml|index\.yaml)$/i, '');
    const result = await renameCollectionAtPath(path, scopePath, title, notebookId, collectionId);
    if (result.errorCode) throw new Error(`集合已更新，但操作尚未完成：${result.errorCode}`);
    return { path: result.filePath };
  }
  const renamedPath = canonicalPath(await files.rename(path, name, scopePath));
  if (renamedPath !== canonicalPath(path)) {
    updateNoteLinksAfterMove(path, renamedPath);
  }
  return { path: renamedPath };
};

export interface RenameLocalDocumentFileRequest {
  path: string;
  name: string;
  scopePath: string;
  /** Explicitly null for files outside a registered notebook. */
  notebook: { id: string; path: string } | null;
  displayId: string;
  collectionId?: string;
  expectFollowupWrite?: boolean;
  onPathChanged: (oldPath: string, newPath: string) => void;
}

export type RenameMarkdownTitleRequest = Omit<RenameLocalDocumentFileRequest, 'name'> & { title: string };

export interface RenameMarkdownTitleResult {
  path: string;
  filename: string;
  changed: boolean;
}

/**
 * Replace characters the backend rejects in file names with spaces, matching
 * `sanitize_filename_component` (`/ \ : * ? " < > |`) plus control characters
 * and a trailing dot, so a title rename never rejects on reserved characters.
 */
export function sanitizeTitleForFilename(title: string): string {
  return title
    .replace(/[/\\:*?"<>|]/g, ' ')
    // Unicode Cc covers C0/C1 controls, matching the backend's `char::is_control`.
    .replace(/\p{Cc}+/gu, ' ')
    .trim()
    .replace(/\.+$/, '')
    .trim();
}

/** Strip the current file's Markdown extension from a requested title. */
function requestedTitleStem(path: string, requestedTitle: string): string {
  const filename = path.split(/[\\/]/).pop() ?? '';
  const extension = filename.match(/(\.markdown|\.md)$/i)?.[0] ?? '';
  let title = requestedTitle.trim();
  if (extension && title.toLowerCase().endsWith(extension.toLowerCase())) {
    title = title.slice(0, -extension.length).trimEnd();
  }
  return title;
}

/** True when the requested title needed filesystem-reserved characters replaced. */
function titleNeededSanitization(path: string, requestedTitle: string): boolean {
  const stem = requestedTitleStem(path, requestedTitle);
  return sanitizeTitleForFilename(stem) !== stem.trim();
}

/** Build a Markdown filename from a title while preserving its extension. */
export function markdownFilenameForTitle(path: string, requestedTitle: string): string | null {
  const title = sanitizeTitleForFilename(requestedTitleStem(path, requestedTitle));
  if (!title || title === '.' || title === '..') return null;
  const extension = (path.split(/[\\/]/).pop() ?? '').match(/(\.markdown|\.md)$/i)?.[0] ?? '';
  return `${title}${extension}`;
}

/**
 * Rename a note title through the shared scoped file operation, coordinating
 * open editor buffers and publishing the new path before releasing the rename
 * lock. The backend owns index and table-reference maintenance.
 */
export async function renameMarkdownTitle({ title, ...request }: RenameMarkdownTitleRequest): Promise<RenameMarkdownTitleResult | null> {
  const name = markdownFilenameForTitle(request.path, title);
  if (!name) return null;
  const result = await renameLocalDocumentFile({ ...request, name });
  if (result.changed && titleNeededSanitization(request.path, title)) {
    toast.info(translate(getCurrentAppLanguage(), 'memo.fileTree.invalidNameReplaced'));
  }
  return result;
}

/** Rename an exact filename with the same session/event protection as a title edit. */
export async function renameLocalDocumentFile({
  path,
  name: filename,
  scopePath,
  notebook,
  displayId,
  collectionId,
  expectFollowupWrite = false,
  onPathChanged,
}: RenameLocalDocumentFileRequest): Promise<RenameMarkdownTitleResult> {
  const sourcePath = canonicalPath(path);
  const currentFilename = sourcePath.split(/[\\/]/).pop() ?? '';
  if (filename === currentFilename) {
    return { path: sourcePath, filename, changed: false };
  }
  if (isExternalDocumentRenameInProgress(displayId)) {
    throw new Error('此笔记正在重命名，请稍后重试');
  }

  const rootPrefix = notebook ? `${canonicalPath(notebook.path).replace(/\/+$/, '')}/` : null;
  const relativePath = rootPrefix && sourcePath.startsWith(rootPrefix)
    ? sourcePath.slice(rootPrefix.length) : null;
  if (notebook && (!notebook.path || !relativePath)) {
    throw new Error('Rename source must belong to the supplied notebook');
  }

  const operation = beginExternalDocumentRename(displayId);
  const cancelExpectedDelete = operation.expectSourceDelete(sourcePath);
  let finishNotebookRename: ((succeeded: boolean) => void) | undefined;
  let renameConfirmed = false;
  try {
    if (notebook && relativePath) {
      finishNotebookRename = beginNotebookPathRename(notebook.id, relativePath);
    }
    const renamed = await renameLocalPath({ path: sourcePath, name: filename, scopePath, notebookId: notebook?.id, collectionId });
    renameConfirmed = true;
    if (expectFollowupWrite) operation.expectFollowupWrite(renamed.path);
    onPathChanged(sourcePath, renamed.path);
    return {
      path: renamed.path,
      filename: renamed.path.split(/[\\/]/).pop() ?? filename,
      changed: true,
    };
  } catch (error) {
    // A projection failure cannot undo the already confirmed filesystem move.
    if (!renameConfirmed) cancelExpectedDelete();
    throw error;
  } finally {
    finishNotebookRename?.(renameConfirmed);
    operation.finish();
  }
}
