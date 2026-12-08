import { beforeEach, describe, expect, it, vi } from 'vitest';

const { rename, updateNoteLinksAfterMove, prepareMovedDocumentForRead, openDocument } = vi.hoisted(() => ({
  rename: vi.fn(async () => 'C:/Notes/New.md'),
  updateNoteLinksAfterMove: vi.fn(),
  prepareMovedDocumentForRead: vi.fn(async () => {}),
  openDocument: vi.fn(),
}));
const bus = vi.hoisted(() => ({ handlers: new Set<(payload: unknown) => void>() }));
vi.mock('@/lib/toast', () => ({ toast: { info: vi.fn(), error: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/i18n', () => ({ translate: (_lang: string, key: string) => key }));
vi.mock('@features/preferences/public/runtime-api', () => ({ getCurrentAppLanguage: () => 'zh-CN' }));
vi.mock('@platform/tauri/event-bus', () => ({
  subscribe: (_name: string, handler: (payload: unknown) => void) => {
    bus.handlers.add(handler);
    return () => bus.handlers.delete(handler);
  },
}));

vi.mock('@platform/tauri/client', () => ({ externalDocuments: { open: openDocument, read: vi.fn() } }));
vi.mock('@platform/tauri/client/desktop', () => ({ files: { rename } }));
vi.mock('@features/memo/services/note-link-rewriter', () => ({ updateNoteLinksAfterMove, prepareMovedDocumentForRead }));

import { toast } from '@/lib/toast';
import {
  localDocumentOperations, markdownFilenameForTitle, prefetchDocumentOpen,
  renameMarkdownTitle, sanitizeTitleForFilename,
} from './local-document-operations';
import { recoveryDraftKeys } from '../store/recovery-draft-store';
import { ensureFileDisplayIdentity, findFileDisplayPath, rebaseFileDisplayPath, reconcileFileDisplays } from '@/lib/file-display-registry';
import { consumeExpectedExternalDocumentEvent, isExternalDocumentRenameInProgress } from '../store/external-document-operation';

/** Let a prefetch's settle callbacks run before asserting on them. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
import { beginNotebookPathRename, publishNotebookPathMove, subscribeNotebookChanges } from '@platform/tauri/notebook-change-events';

describe('local note rename', () => {
  beforeEach(() => vi.clearAllMocks());

  it('schedules link updates after the editor title renames the file', async () => {
    const identity = ensureFileDisplayIdentity('C:/Notes/Old.md');
    const result = await renameMarkdownTitle({
      path: 'C:/Notes/Old.md',
      title: 'New',
      scopePath: 'C:/Notes',
      notebook: null,
      displayId: identity.displayId,
      onPathChanged: vi.fn(),
    });
    expect(result?.path).toBe('C:/Notes/New.md');
    expect(updateNoteLinksAfterMove).toHaveBeenCalledWith('C:/Notes/Old.md', 'C:/Notes/New.md');
  });

  it('protects the open document and selection from a watcher delete during the real rename use case', async () => {
    const identity = ensureFileDisplayIdentity('C:/RenameRace/folder/Old.md');
    reconcileFileDisplays([identity]);
    let currentPath = identity.path;
    let selectedPath: string | null = 'folder/Old.md';
    const stop = subscribeNotebookChanges(change => {
      if (change.kind === 'resource-deleted') { currentPath = ''; selectedPath = null; }
      if (change.kind === 'path-moved') selectedPath = change.relativePath;
    });
    rename.mockImplementationOnce(async () => {
      for (const handler of bus.handlers) handler({ notebookId: 'book', relativePath: 'folder/Old.md', deleted: true });
      expect(currentPath).toBe(identity.path);
      expect(selectedPath).toBe('folder/Old.md');
      publishNotebookPathMove({ changeId: 'race', notebookId: 'book', previousRelativePath: 'folder/Old.md', relativePath: 'folder/New.md', directory: false });
      return 'C:/RenameRace/folder/New.md';
    });
    try {
      await renameMarkdownTitle({
        path: identity.path, title: 'New', scopePath: 'C:/RenameRace/folder', notebook: { id: 'book', path: 'C:/RenameRace' }, displayId: identity.displayId,
        onPathChanged: (previous, next) => { rebaseFileDisplayPath(previous, next, identity.displayId); currentPath = next; },
      });
      expect(currentPath).toBe('C:/RenameRace/folder/New.md');
      expect(selectedPath).toBe('folder/New.md');
      expect(findFileDisplayPath(identity.displayId)).toBe(currentPath);
      expect(isExternalDocumentRenameInProgress(identity.displayId)).toBe(false);
    } finally { stop(); }
  });

  it('releases the rename lock and delivers a real source deletion if the rename fails', async () => {
    const identity = ensureFileDisplayIdentity('C:/RenameFailure/Old.md');
    reconcileFileDisplays([identity]);
    const handler = vi.fn();
    const stop = subscribeNotebookChanges(handler);
    rename.mockImplementationOnce(async () => {
      for (const notify of bus.handlers) notify({ notebookId: 'failure-book', relativePath: 'Old.md', deleted: true });
      expect(handler).not.toHaveBeenCalled();
      throw new Error('FILE_NOT_FOUND');
    });
    try {
      await expect(renameMarkdownTitle({
        path: identity.path, title: 'New', scopePath: 'C:/RenameFailure',
        notebook: { id: 'failure-book', path: 'C:/RenameFailure' }, displayId: identity.displayId, onPathChanged: vi.fn(),
      })).rejects.toThrow('FILE_NOT_FOUND');
      expect(handler).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'resource-deleted' }));
      expect(isExternalDocumentRenameInProgress(identity.displayId)).toBe(false);
    } finally { stop(); }
  });

  it('keeps a confirmed move protected even if the UI projection throws', async () => {
    const identity = ensureFileDisplayIdentity('C:/ProjectionFailure/Old.md');
    reconcileFileDisplays([identity]);
    rename.mockResolvedValueOnce('C:/ProjectionFailure/New.md');
    await expect(renameMarkdownTitle({
      path: identity.path, title: 'New', scopePath: 'C:/ProjectionFailure',
      notebook: { id: 'projection-book', path: 'C:/ProjectionFailure' }, displayId: identity.displayId,
      onPathChanged: () => { throw new Error('projection failed'); },
    })).rejects.toThrow('projection failed');
    expect(consumeExpectedExternalDocumentEvent(identity.path, 'deleted', 'missing')).toBe(true);
    expect(isExternalDocumentRenameInProgress(identity.displayId)).toBe(false);

    // The notebook event guard was released independently of the UI failure.
    const finish = beginNotebookPathRename('projection-book', 'Old.md');
    finish(true);
  });

  it('rejects an inconsistent notebook context before taking locks or changing a file', async () => {
    const identity = ensureFileDisplayIdentity('C:/Outside/Old.md');
    const calls = rename.mock.calls.length;
    await expect(renameMarkdownTitle({
      path: identity.path, title: 'New', scopePath: 'C:/Outside',
      notebook: { id: 'wrong-book', path: 'C:/OtherNotebook' }, displayId: identity.displayId, onPathChanged: vi.fn(),
    })).rejects.toThrow('Rename source must belong');
    expect(rename.mock.calls).toHaveLength(calls);
    expect(isExternalDocumentRenameInProgress(identity.displayId)).toBe(false);
  });

  it('replaces filesystem-reserved characters with spaces instead of rejecting', async () => {
    const identity = ensureFileDisplayIdentity('C:/Notes/Old.md');
    rename.mockResolvedValueOnce('C:/Notes/New  draft.md');
    const result = await renameMarkdownTitle({
      path: 'C:/Notes/Old.md',
      title: 'New: draft',
      scopePath: 'C:/Notes',
      notebook: null,
      displayId: identity.displayId,
      onPathChanged: vi.fn(),
    });
    expect(rename).toHaveBeenLastCalledWith('C:/Notes/Old.md', 'New  draft.md', 'C:/Notes');
    expect(result?.filename).toBe('New  draft.md');
    expect(toast.info).toHaveBeenCalledExactlyOnceWith('memo.fileTree.invalidNameReplaced');
  });

  it('does not toast when the title needs no sanitization', async () => {
    const identity = ensureFileDisplayIdentity('C:/Notes/Old.md');
    rename.mockResolvedValueOnce('C:/Notes/New.md');
    await renameMarkdownTitle({
      path: 'C:/Notes/Old.md',
      title: 'New',
      scopePath: 'C:/Notes',
      notebook: null,
      displayId: identity.displayId,
      onPathChanged: vi.fn(),
    });
    expect(toast.info).not.toHaveBeenCalled();
  });
});

describe('document open sharing', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lets a second reader join the open already in flight for the same path', async () => {
    let finish!: (value: unknown) => void;
    openDocument.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    // The editor opens with checkpoints; the artifact probe asks for none.
    const editor = localDocumentOperations.open({ path: '/n/a.md', scopePath: '/n', recoveryKeys: ['file:a'] });
    const probe = localDocumentOperations.open({ path: '/n/a.md', scopePath: '/n' });
    await flush();
    expect(openDocument).toHaveBeenCalledOnce();
    finish({ content: 'body', modifiedAtMs: null, recoveryDrafts: [] });
    await expect(editor).resolves.toMatchObject({ content: 'body' });
    await expect(probe).resolves.toMatchObject({ content: 'body' });
  });

  it('never satisfies a checkpoint read from an open that carries none', async () => {
    openDocument.mockResolvedValue({ content: 'body', modifiedAtMs: null, recoveryDrafts: [] });
    await localDocumentOperations.open({ path: '/n/b.md', scopePath: '/n' });
    const withKeys = localDocumentOperations.open({ path: '/n/b.md', scopePath: '/n', recoveryKeys: ['file:b'] });
    await flush();
    expect(openDocument).toHaveBeenCalledTimes(2);
    expect(openDocument).toHaveBeenLastCalledWith(expect.objectContaining({ recoveryKeys: ['file:b'] }));
    await withKeys;
  });

  it('does not share across different scopes for the same path', async () => {
    openDocument.mockResolvedValue({ content: 'body', modifiedAtMs: null, recoveryDrafts: [] });
    await Promise.all([
      localDocumentOperations.open({ path: '/n/c.md', scopePath: '/n' }),
      localDocumentOperations.open({ path: '/n/c.md', scopePath: '/other' }),
    ]);
    expect(openDocument).toHaveBeenCalledTimes(2);
  });

  it('lets the real open consume a body prefetched before navigation finished', async () => {
    openDocument.mockReset();
    openDocument.mockResolvedValue({ content: 'warm', modifiedAtMs: null, recoveryDrafts: [] });
    // The tree knows the scope, so the read starts before the classification
    // round trip and the React commit that follow it.
    prefetchDocumentOpen({ path: '/n/warm.md', scopePath: '/n' });
    await flush();
    expect(openDocument).toHaveBeenCalledOnce();

    const keys = recoveryDraftKeys({ kind: 'md', path: '/n/warm.md', displayId: '' });
    const opened = await localDocumentOperations.open({
      path: '/n/warm.md', scopePath: '/n', recoveryKeys: keys,
    });
    expect(opened.content).toBe('warm');
    // The editor joined the prefetched read instead of starting a second one.
    expect(openDocument).toHaveBeenCalledOnce();
  });

  it('lets a probe mounting with the editor share the prefetched body', async () => {
    openDocument.mockReset();
    openDocument.mockResolvedValue({ content: 'shared', modifiedAtMs: null, recoveryDrafts: [] });
    prefetchDocumentOpen({ path: '/n/shared.md', scopePath: '/n' });
    await flush();
    const keys = recoveryDraftKeys({ kind: 'md', path: '/n/shared.md', displayId: '' });
    // The document container opens with checkpoints; the plugin-artifact probe
    // in the same commit asks for none.
    const [editor, probe] = await Promise.all([
      localDocumentOperations.open({ path: '/n/shared.md', scopePath: '/n', recoveryKeys: keys }),
      localDocumentOperations.open({ path: '/n/shared.md', scopePath: '/n' }),
    ]);
    expect(editor.content).toBe('shared');
    expect(probe.content).toBe('shared');
    expect(openDocument).toHaveBeenCalledOnce();
  });

  it('consumes a prefetched body once so a later reload reads the file again', async () => {
    openDocument.mockReset();
    openDocument.mockResolvedValue({ content: 'before-external-edit', modifiedAtMs: null, recoveryDrafts: [] });
    prefetchDocumentOpen({ path: '/n/edited.md', scopePath: '/n' });
    await flush();
    await localDocumentOperations.open({ path: '/n/edited.md', scopePath: '/n' });
    // Let the consumption window close.
    await flush();

    // A watcher-driven reload must not be served the bytes captured before the
    // external write, so the second read has to reach the host.
    openDocument.mockResolvedValue({ content: 'after-external-edit', modifiedAtMs: null, recoveryDrafts: [] });
    const reloaded = await localDocumentOperations.open({ path: '/n/edited.md', scopePath: '/n' });
    expect(openDocument).toHaveBeenCalledTimes(2);
    expect(reloaded.content).toBe('after-external-edit');
  });

  it('refuses a prefetch whose navigation was abandoned before it was consumed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
    try {
      openDocument.mockReset();
      openDocument.mockResolvedValue({ content: 'from-abandoned-click', modifiedAtMs: null, recoveryDrafts: [] });
      prefetchDocumentOpen({ path: '/n/abandoned.md', scopePath: '/n' });
      // Let the read resolve, then let the navigation die unclaimed.
      await vi.advanceTimersByTimeAsync(0);
      vi.advanceTimersByTime(1_000);

      // A watcher reload arriving later must not be handed bytes the abandoned
      // click read, or an external write in that window stays invisible.
      openDocument.mockResolvedValue({ content: 'after-external-edit', modifiedAtMs: null, recoveryDrafts: [] });
      const reloaded = await localDocumentOperations.open({ path: '/n/abandoned.md', scopePath: '/n' });
      expect(openDocument).toHaveBeenCalledTimes(2);
      expect(reloaded.content).toBe('after-external-edit');
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a prefetch scoped to the path and scope it was issued for', async () => {
    openDocument.mockReset();
    openDocument.mockResolvedValue({ content: 'scoped', modifiedAtMs: null, recoveryDrafts: [] });
    prefetchDocumentOpen({ path: '/n/scoped.md', scopePath: '/n' });
    await flush();
    await localDocumentOperations.open({ path: '/n/scoped.md', scopePath: '/elsewhere' });
    // Different scope: a different authorization, so a different read.
    expect(openDocument).toHaveBeenCalledTimes(2);
  });
});

describe('markdownFilenameForTitle sanitization', () => {
  it('replaces filesystem-reserved characters with spaces', () => {
    expect(sanitizeTitleForFilename('a/b\\c:d*e?f"g<h>i|j')).toBe('a b c d e f g h i j');
    expect(sanitizeTitleForFilename('  spaced  ')).toBe('spaced');
  });

  it('folds control characters to spaces', () => {
    expect(sanitizeTitleForFilename('a\tb')).toBe('a b');
  });

  it('strips a trailing dot', () => {
    expect(sanitizeTitleForFilename('draft.')).toBe('draft');
    expect(sanitizeTitleForFilename('a:b.')).toBe('a b');
  });

  it('builds a sanitized filename while preserving the extension', () => {
    expect(markdownFilenameForTitle('C:/Notes/Old.md', 'New: draft')).toBe('New  draft.md');
    expect(markdownFilenameForTitle('C:/Notes/Old.markdown', 'x/y?z')).toBe('x y z.markdown');
  });

  it('returns null when the sanitized title is empty', () => {
    expect(markdownFilenameForTitle('C:/Notes/Old.md', ':::')).toBe(null);
  });
});
