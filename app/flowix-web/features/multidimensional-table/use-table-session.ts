import { registerDirectoryNotes } from './table-directory-reconcile';
import { mergeTableNotes } from './table-note-sync';
import { createTableSyncQueue } from './table-sync-queue';
import { normalizeTableSessionDocument, writeTableSessionDocument } from './table-session-document';
import { useI18n } from '@/lib/i18n';
import { friendlyErrorMessage } from '@/lib/friendly-error-message';
import { createSaveBarrier } from '@/lib/save-barrier';
import { createLogger } from '@/lib/logger';
import { hydrateTablePresets } from './table-preset-bindings';
import { subscribePropertyPresets } from '@features/properties/public/preset-api';
import { collectionSessionKey } from '@/lib/collection-session-key';
import { canonicalDirectoryPath } from '@/lib/path';
import { reuseCollectionValue } from '@features/collection/public/content-equality-api';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collections, externalDocuments, notes as notesClient, type NoteEntry } from '@platform/tauri/client';
import { subscribe } from '@platform/tauri/event-bus';
import { subscribeNotebookChanges, type NotebookChange } from '@platform/tauri/notebook-change-events';
import { toast } from '@/lib/toast';
import { findFileDisplayPath, type FileDisplayIdentity } from '@/lib/file-display-registry';
import { parseTableSourceAsync } from './parse-table-document';
import { serializeTableDocument, parseTableSource, type MultidimensionalTableDocument } from './model';
import type { CollectionDocumentV2, CollectionDomain } from '@features/collection/public/model-api';
import { isSameCollectionFile, publishCollectionContent, subscribeCollectionContent } from '@features/collection/public/content-events-api';
import { bindTablePresetsFromSnapshot } from '@features/properties/public/preset-service-api';

const logger = createLogger('table-session');
const TABLE_SYNC_QUEUE_MAX_PENDING = 64;

interface TableSessionOptions {
  editable?: boolean;
  expectedCollectionId?: string | null;
  filePath: string;
  fileIdentity?: FileDisplayIdentity;
  notebookPath: string | null;
  notebookId: string | null;
}

export function useTableSession({ filePath, fileIdentity, notebookPath: rawNotebookPath, notebookId, expectedCollectionId, editable = true }: TableSessionOptions) {
  const { t } = useI18n();
  const editableRef = useRef(editable); editableRef.current = editable;
  const notebookPath = rawNotebookPath ? canonicalDirectoryPath(rawNotebookPath) : null;
  const displayId = fileIdentity?.displayId;
  const sessionKey = collectionSessionKey({ filePath, fileIdentity, notebookPath, notebookId, expectedCollectionId });
  const currentSessionKeyRef = useRef(sessionKey);
  currentSessionKeyRef.current = sessionKey;
  const getCurrentFilePath = useCallback(() => (
    displayId
      ? findFileDisplayPath(displayId) ?? filePath
      : filePath
  ), [displayId, filePath]);

  const [document, setDocument] = useState<MultidimensionalTableDocument | null>(null);
  const documentRef = useRef(document);
  documentRef.current = document;
  const linkedPaths = useMemo(() => new Set(document?.dataset.records.include
    .map((record) => record.note_path.replace(/\\/g, '/')).filter(Boolean) ?? []), [document?.dataset.records.include]);
  const linkedPathsRef = useRef(linkedPaths);
  linkedPathsRef.current = linkedPaths;
  const collectionIdRef = useRef<string | null>(null);
  collectionIdRef.current = document?.collection.id ?? null;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSavingState] = useState(false);
  const [saveFailed, setSaveFailedState] = useState(false);
  const saveBarrier = useMemo(createSaveBarrier, [sessionKey]);
  const setSaveFailed = useCallback((failed: boolean) => {
    if (failed) saveBarrier.fail();
    else saveBarrier.resetFailure();
    setSaveFailedState(failed);
  }, [saveBarrier]);
  useEffect(() => () => saveBarrier.cancel(), [saveBarrier]);
  /** 上一次写盘失败留下的意图，供离开前自动重试；成功后立即清空。 */
  const pendingWriteRef = useRef<{ document: MultidimensionalTableDocument; sequence: number } | null>(null);
  const lastSaveFailureRef = useRef<'conflict' | 'error' | null>(null);
  const savingRef = useRef(false);
  const saveEpochRef = useRef(0);
  const setSaving = useCallback((next: boolean) => {
    if (next && !savingRef.current) saveEpochRef.current += 1;
    if (next && !savingRef.current) setSaveFailed(false);
    savingRef.current = next;
    saveBarrier.setSaving(next);
    setSavingState(next);
  }, [saveBarrier, setSaveFailed]);
  const [notes, setNotes] = useState<NoteEntry[]>([]);
  useEffect(() => subscribePropertyPresets(() => {
    setDocument((current) => current ? hydrateTablePresets(current) : current);
  }), []);
  const [resolvedNotebookId, setResolvedNotebookId] = useState<string | null>(notebookId);
  const resolvedNotebookIdRef = useRef(notebookId);
  const [notesLoadError, setNotesLoadError] = useState<string | null>(null);
  const [stateSessionKey, setStateSessionKey] = useState(sessionKey);
  const [loadGeneration, setLoadGeneration] = useState(0);
  const loadSequenceRef = useRef(0);
  const mountedRef = useRef(false);
  const sourceContentRef = useRef<{
    sessionKey: string;
    content: string;
    domain: CollectionDomain | null;
    collection: Pick<MultidimensionalTableDocument['collection'], 'id' | 'revision'>;
  } | null>(null);
  const loadedSessionKeyRef = useRef<string | null>(null);
  const writeLocksRef = useRef(new Set<string>());
  // hybrid 集合文档（v3）里本表格所在的数据域；v1/v2 单类型文件为 null。
  const pendingNotePropertiesRef = useRef(new Map<string, Set<string>>());
  const syncSequenceRef = useRef(0);
  const syncQueue = useMemo(() => createTableSyncQueue<NotebookChange>(
    (error) => logger.warn('note sync queue failed', { error }), TABLE_SYNC_QUEUE_MAX_PENDING,
  ), []);
  const syncNotesRef = useRef<(event: NotebookChange) => void>(() => {});
  const unresolvedNotebookEventsRef = useRef(new Map<string, Array<Extract<NotebookChange, { kind: 'path-moved' }>>>());
  const pendingTableSyncRef = useRef(false);
  const pendingRenamesRef = useRef(new Map<string, string>());
  const renameErrorRef = useRef<string | null>(null);
  const recoveryErrorRef = useRef<string | null>(null);
  const directoryErrorRef = useRef<string | null>(null);
  const scanDirectoryNotes = useCallback((notebook: string, table: MultidimensionalTableDocument) => (
    collections.scanNoteDirectory(notebook, table.collection.id,
      table.dataset.records.include.map((record) => record.note_path.replace(/\\/g, '/')).filter(Boolean))
  ), []);
  const checkRenamedReferences = useCallback((next: MultidimensionalTableDocument) => {
    for (const [oldPath] of pendingRenamesRef.current) {
      const stale = next.dataset.records.include.some((record) => {
        const path = record.note_path.replace(/\\/g, '/');
        return path === oldPath || path.startsWith(`${oldPath}/`);
      });
      if (!stale) pendingRenamesRef.current.delete(oldPath);
    }
    const first = pendingRenamesRef.current.entries().next().value;
    return first ? `笔记已移动到 ${first[1]}，但表格关联更新失败，请重新关联该笔记。` : null;
  }, []);
  const requestTableSync = useCallback((oldPath: string, newPath: string) => {
    pendingRenamesRef.current.set(oldPath.replace(/\\/g, '/'), newPath.replace(/\\/g, '/'));
    pendingTableSyncRef.current = true;
  }, []);
  const requestTableReload = useCallback(() => { pendingTableSyncRef.current = true; }, []);

  const isCurrentSession = useCallback((sequence: number, key: string) => (
    sequence === loadSequenceRef.current && key === currentSessionKeyRef.current
  ), []);
  const isCurrentSessionForKey = useCallback((sequence: number) => (
    isCurrentSession(sequence, sessionKey)
  ), [isCurrentSession, sessionKey]);

  const reportSaveFailure = useCallback((sequence: number) => {
    if (isCurrentSession(sequence, sessionKey)) {
      setSaveFailed(true);
      pendingTableSyncRef.current = true;
    }
  }, [isCurrentSession, sessionKey, setSaveFailed]);

  const load = useCallback(async () => {
    syncSequenceRef.current += 1;
    syncQueue.reset();
    unresolvedNotebookEventsRef.current.clear();
    pendingTableSyncRef.current = false;
    const sequence = ++loadSequenceRef.current;
    const key = sessionKey;
    setStateSessionKey(key);
    setLoadGeneration(sequence);
    setLoadError(null);
    setDocument(null);
    setSaveFailed(false);
    setSaving(false);
    setNotes([]);
    pendingNotePropertiesRef.current.clear();
    resolvedNotebookIdRef.current = notebookId;
    setResolvedNotebookId(notebookId);
    setNotesLoadError(null);
    sourceContentRef.current = null;
    loadedSessionKeyRef.current = null;
    pendingWriteRef.current = null;
    lastSaveFailureRef.current = null;

    /** 旧格式迁移改写了文件：等本次载入落定后再广播，避免自己的订阅在载入中途抢跑。 */
    let migratedContent: { content: string; envelope?: CollectionDocumentV2 } | null = null;
    let recoveryError: string | null = null;

    try {
      if (notebookId) {
        try {
          const pending = await collections.recoverNoteMoves(notebookId);
          if (pending.length > 0) recoveryError = `有 ${pending.length} 条笔记移动记录无法自动确认。请检查：${pending[0].oldPath} → ${pending[0].newPath}`;
        } catch {
          recoveryError = '无法恢复笔记移动记录，请检查集合文件后重试。';
        }
      }
      if (!isCurrentSession(sequence, key)) return;
      recoveryErrorRef.current = recoveryError;
      const source = await externalDocuments.read(getCurrentFilePath(), notebookPath);
      if (!isCurrentSession(sequence, key)) return;
      let parsed = await parseTableSourceAsync(source);
      if (!isCurrentSession(sequence, key)) return;
      let sourceContent = source;
      if (editableRef.current && parsed.legacy) {
        const migration = await externalDocuments.write({ filePath: getCurrentFilePath(), content: serializeTableDocument(parsed.document), expectedContent: source, scopePath: notebookPath });
        if (!isCurrentSession(sequence, key)) return;
        if (migration.status === 'saved') {
          sourceContent = migration.content;
          migratedContent = { content: migration.content };
        }
        else if (migration.status === 'conflict') {
          const latest = await parseTableSourceAsync(migration.diskContent);
          if (!isCurrentSession(sequence, key)) return;
          if (latest.document.collection.id !== parsed.document.collection.id) throw new Error('表格身份已变化，无法迁移旧格式');
          parsed = latest;
          sourceContent = migration.diskContent;
        } else if (migration.status === 'error') throw new Error(migration.message);
      }

      // DB definitions are a runtime projection. Persist it with the next explicit
      // table edit, rather than making opening a table depend on a rewrite.
      let next = await bindTablePresetsFromSnapshot(parsed.document);
      if (!isCurrentSession(sequence, key)) return;

      let noteLoadError: string | null = recoveryError;
      let resolvedId = notebookId;
      if (!resolvedId) {
        try {
          resolvedId = (await notesClient.resolveLocation(getCurrentFilePath())).notebookId;
        } catch (error) {
          noteLoadError = friendlyErrorMessage(error, t, 'errors.friendly.notesLoad');
        }
      }
      if (!isCurrentSession(sequence, key)) return;

      let entries: NoteEntry[] = [];
      if (resolvedId) {
        try {
          entries = await scanDirectoryNotes(resolvedId, next);
          if (!isCurrentSession(sequence, key)) return;
          directoryErrorRef.current = null;
        } catch {
          if (!isCurrentSession(sequence, key)) return;
          directoryErrorRef.current = '无法完整读取表格笔记目录，暂不能确认关联状态。';
          pendingTableSyncRef.current = true;
          noteLoadError = directoryErrorRef.current;
        }
      } else if (!noteLoadError) {
        noteLoadError = t('errors.friendly.notesLoad');
      }
      if (!isCurrentSession(sequence, key)) return;

      // The directory scan excludes targets of pending moves.
      if (editableRef.current && resolvedId && !directoryErrorRef.current) {
        const indexed = registerDirectoryNotes(parsed.document, entries);
        if (indexed) {
          const result = await writeTableSessionDocument({ document: indexed, source: sourceContent, domain: parsed.domain, filePath: getCurrentFilePath(), notebookPath });
          if (!isCurrentSession(sequence, key)) return;
          if (result.status === 'saved') {
            parsed = { ...parsed, domain: result.domain };
            sourceContent = result.content;
            migratedContent = { content: result.content, envelope: result.envelope };
            next = await bindTablePresetsFromSnapshot(result.document);
          } else if (result.status === 'conflict') {
            parsed = await parseTableSourceAsync(result.diskContent);
            if (!isCurrentSession(sequence, key)) return;
            next = await bindTablePresetsFromSnapshot(parsed.document);
            sourceContent = result.diskContent;
            noteLoadError = '表格索引已被其他操作更新，请刷新后重试登记。';
          } else {
            noteLoadError = '目录笔记索引登记失败，请刷新后重试。';
          }
        }
      }
      if (!isCurrentSession(sequence, key)) return;

      // Keep unresolved paths in the table file so users can see and repair a
      // broken reference. A successful note-list read is not permission to
      // erase the path: the file may have moved or the index may be catching up.
      next = normalizeTableSessionDocument(next);

      sourceContentRef.current = { sessionKey: key, content: sourceContent, domain: parsed.domain, collection: next.collection };
      loadedSessionKeyRef.current = key;
      setDocument(next);
      setNotes(entries);
      resolvedNotebookIdRef.current = resolvedId;
      setResolvedNotebookId(resolvedId);
      const unresolvedMoves = resolvedId ? unresolvedNotebookEventsRef.current.get(resolvedId) : undefined;
      if (unresolvedMoves) {
        for (const event of unresolvedMoves) requestTableSync(event.previousRelativePath, event.relativePath);
        pendingTableSyncRef.current = true;
      }
      unresolvedNotebookEventsRef.current.clear();
      const renameError = checkRenamedReferences(next);
      renameErrorRef.current = renameError;
      setNotesLoadError(noteLoadError ?? renameError);
      if (pendingTableSyncRef.current && resolvedId) {
        syncNotesRef.current({ notebookId: resolvedId, kind: 'query-invalidated', relativePath: null });
      }
      if (migratedContent !== null) {
        publishCollectionContent({ indexPath: getCurrentFilePath(), notebookPath, ...migratedContent });
      }
    } catch (error) {
      if (isCurrentSession(sequence, key)) setLoadError(friendlyErrorMessage(error, t, 'errors.friendly.tableLoad'));
    }
  }, [checkRenamedReferences, getCurrentFilePath, isCurrentSession, notebookId, notebookPath, requestTableSync, scanDirectoryNotes, sessionKey, setSaveFailed, setSaving, syncQueue, t]);

  // A rename changes the path prop, not the live table session. Read the latest
  // loader when the file identity or notebook scope changes, while keeping the
  // current in-memory table mounted for path-only changes.
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);
  useEffect(() => {
    const pendingRenames = pendingRenamesRef.current;
    const unresolvedEvents = unresolvedNotebookEventsRef.current;
    mountedRef.current = true;
    void loadRef.current();
    return () => {
      // Invalidate reads and writes when this table surface changes or unmounts.
      mountedRef.current = false;
      loadSequenceRef.current += 1;
      syncQueue.reset();
      unresolvedEvents.clear();
      pendingRenames.clear();
      renameErrorRef.current = null;
      recoveryErrorRef.current = null;
      directoryErrorRef.current = null;
    };
  }, [sessionKey, syncQueue]);

  const performNoteSync = useCallback(async (event: NotebookChange) => {
    const notebook = resolvedNotebookIdRef.current;
    if (!notebook || event.notebookId !== notebook) return;
    const key = sessionKey;
    if (loadedSessionKeyRef.current !== key) {
      pendingTableSyncRef.current = true;
      return;
    }
    if (savingRef.current) {
      pendingTableSyncRef.current = true;
      return;
    }
    const baselineAtStart = sourceContentRef.current?.content;
    const saveEpochAtStart = saveEpochRef.current;
    const generation = loadSequenceRef.current;
    const syncSequence = ++syncSequenceRef.current;
    const isCurrent = () => isCurrentSession(generation, key) && syncSequence === syncSequenceRef.current;
    const deferIfSaved = () => {
      if (!savingRef.current && saveEpochRef.current === saveEpochAtStart) return false;
      pendingTableSyncRef.current = true;
      if (!savingRef.current) syncNotesRef.current({ notebookId: notebook, kind: 'query-invalidated', relativePath: null });
      return true;
    };
    if ((event.kind !== 'query-invalidated' && event.kind !== 'resource-updated') || !event.relativePath) {
      pendingTableSyncRef.current = true;
    }
    let needsTableSync = pendingTableSyncRef.current;
    try {
      const singlePath = !needsTableSync && event.relativePath?.replace(/\\/g, '/');
      const singleEntry = event.kind === 'resource-updated'
        ? event.entry
        : singlePath ? await notesClient.getIndexed(notebook, singlePath) : null;
      if (singlePath && !singleEntry) {
        pendingTableSyncRef.current = true;
        needsTableSync = true;
      }
      let entries = singleEntry ? [singleEntry] : [];
      if (!isCurrent()) return;
      if (deferIfSaved()) return;
      if (!needsTableSync) {
        setNotes((current) => mergeTableNotes(current, entries, needsTableSync, pendingNotePropertiesRef.current));
        setNotesLoadError(directoryErrorRef.current ?? recoveryErrorRef.current ?? renameErrorRef.current);
        return;
      }
      const diskContent = await externalDocuments.read(getCurrentFilePath(), notebookPath);
      if (!isCurrent()) return;
      const parsed = await parseTableSourceAsync(diskContent);
      let domain = parsed.domain;
      let next = normalizeTableSessionDocument(parsed.document);
      if (!isCurrent()) return;
      if (collectionIdRef.current && next.collection.id !== collectionIdRef.current) throw new Error('表格身份已变化，请重新打开');
      try {
        entries = await scanDirectoryNotes(notebook, next);
        if (!isCurrent()) return;
        directoryErrorRef.current = null;
      } catch {
        if (!isCurrent()) return;
        directoryErrorRef.current = '无法完整读取表格笔记目录，暂不能确认关联状态。';
        pendingTableSyncRef.current = true;
        setNotesLoadError(directoryErrorRef.current);
        return;
      }
      let baseline = diskContent;
      if (deferIfSaved()) return;
      if (sourceContentRef.current?.content !== baselineAtStart) {
        pendingTableSyncRef.current = true;
        syncNotesRef.current({ notebookId: notebook, kind: 'query-invalidated', relativePath: null });
        return;
      }
      if (editableRef.current && !directoryErrorRef.current && !renameErrorRef.current) {
        const indexed = registerDirectoryNotes(next, entries);
        const lockKey = `${generation}:${key}`;
        if (indexed && !writeLocksRef.current.has(lockKey)) {
          writeLocksRef.current.add(lockKey);
          try {
            const result = await writeTableSessionDocument({ document: indexed, source: baseline, domain, filePath: getCurrentFilePath(), notebookPath });
            if (!isCurrent()) return;
            if (result.status === 'saved') {
              baseline = result.content;
              domain = result.domain;
              next = normalizeTableSessionDocument(result.document);
              publishCollectionContent({ indexPath: getCurrentFilePath(), notebookPath, content: result.content, envelope: result.envelope });
            } else {
              pendingTableSyncRef.current = true;
              setNotesLoadError('目录笔记索引登记未完成，请刷新后重试。');
              return;
            }
          } finally { writeLocksRef.current.delete(lockKey); }
        }
      }
      if (!isCurrent()) return;
      if (deferIfSaved()) return;
      const sourceChanged = sourceContentRef.current?.content !== baseline;
      sourceContentRef.current = { sessionKey: key, content: baseline, domain, collection: next.collection };
      setNotes((current) => mergeTableNotes(current, entries, needsTableSync, pendingNotePropertiesRef.current));
      const renameError = checkRenamedReferences(next);
      if (renameError && renameError !== renameErrorRef.current) toast.error(renameError);
      renameErrorRef.current = renameError;
      setNotesLoadError(directoryErrorRef.current ?? recoveryErrorRef.current ?? renameError);
      if (sourceChanged) setDocument((current) => current ? { ...next,
        dataset: reuseCollectionValue(current.dataset, next.dataset),
        views: reuseCollectionValue(current.views, next.views),
      } : next);
      pendingTableSyncRef.current = Boolean(directoryErrorRef.current);
    } catch (error) {
      if (isCurrent()) {
        pendingTableSyncRef.current = true;
        setNotesLoadError(friendlyErrorMessage(error, t, 'errors.friendly.notesLoad'));
      }
    }
  }, [checkRenamedReferences, getCurrentFilePath, isCurrentSession, notebookPath, scanDirectoryNotes, sessionKey, t]);

  const syncNotes = useCallback((event: NotebookChange) => {
    syncQueue.enqueue(event, performNoteSync, (latest) => {
      // A collection scan reconciles create/delete/update events together.
      // Path moves are already retained in pendingRenamesRef by requestTableSync.
      pendingTableSyncRef.current = true;
      return { notebookId: latest.notebookId, kind: 'query-invalidated', relativePath: null };
    });
  }, [performNoteSync, syncQueue]);
  syncNotesRef.current = syncNotes;

  useEffect(() => {
    if (!saving && !savingRef.current && pendingTableSyncRef.current && resolvedNotebookId) {
      void syncNotes({ notebookId: resolvedNotebookId, kind: 'query-invalidated', relativePath: null });
    }
  }, [resolvedNotebookId, saving, syncNotes]);

  useEffect(() => subscribeNotebookChanges(
    (event) => {
      // Batch deletes publish one notebook invalidation after all path events.
      if (event.kind === 'resource-deleted' && event.batchMember) return;
      if (event.relativePath && /\.(table|lib)\.ya?ml$/i.test(event.relativePath)) return;
      if (!resolvedNotebookIdRef.current && !loadedSessionKeyRef.current) {
        // All ordinary changes coalesce into one post-load scan per notebook.
        // Moves retain their paths for reference-repair diagnostics.
        const moves = unresolvedNotebookEventsRef.current.get(event.notebookId) ?? [];
        if (event.kind === 'path-moved') moves.push(event);
        unresolvedNotebookEventsRef.current.set(event.notebookId, moves);
      } else if (event.notebookId === resolvedNotebookIdRef.current) {
        const table = documentRef.current;
        if (table && !pendingTableSyncRef.current && event.relativePath) {
          const prefix = `.flowix/database/${table.collection.id}/`;
          const paths = event.kind === 'path-moved' ? [event.previousRelativePath, event.relativePath] : [event.relativePath];
          const relevant = paths.some((raw) => {
            const path = raw.replace(/\\/g, '/');
            return path.startsWith(prefix) || prefix.startsWith(`${path}/`) || linkedPathsRef.current.has(path)
              || (event.kind !== 'resource-updated'
                && [...linkedPathsRef.current].some((linked) => linked.startsWith(`${path}/`)));
          });
          if (!relevant) return;
        }
        if (event.kind === 'path-moved') requestTableSync(event.previousRelativePath, event.relativePath);
        void syncNotes(event);
      }
    },
  ), [requestTableSync, resolvedNotebookId, syncNotes]);

  const save = useCallback(async (
    next: MultidimensionalTableDocument,
    keepSaving = false,
    expectedSequence = loadSequenceRef.current,
  ): Promise<boolean> => {
    if (!editableRef.current) return false;
    const sequence = expectedSequence;
    const key = sessionKey;
    if (!isCurrentSession(sequence, key)) return false;
    const lockKey = `${sequence}:${key}`;
    if (writeLocksRef.current.has(lockKey)) {
      logger.warn('save rejected', { reason: 'write-in-progress' });
      toast.error(t('errors.ui.tableSaving'));
      return false;
    }
    const source = sourceContentRef.current;
    if (loadedSessionKeyRef.current !== key || source?.sessionKey !== key) {
      logger.warn('save rejected', { reason: 'not-loaded' });
      toast.error(t('errors.ui.tableLoading'));
      return false;
    }

    writeLocksRef.current.add(lockKey);
    pendingWriteRef.current = { document: next, sequence };
    lastSaveFailureRef.current = null;
    setSaving(true);
    try {
      const result = await writeTableSessionDocument({
        document: next, source: source.content, domain: source.domain,
        filePath: getCurrentFilePath(), notebookPath,
      });
      if (result.status === 'saved') {
        pendingWriteRef.current = null;
        if (!isCurrentSession(sequence, key)) {
          if (mountedRef.current && currentSessionKeyRef.current === key) void load();
          return true;
        }
        sourceContentRef.current = { ...source, content: result.content, domain: result.domain, collection: result.document.collection };
        setDocument(result.document);
        const previousRenameError = renameErrorRef.current;
        const renameError = checkRenamedReferences(result.document);
        renameErrorRef.current = renameError;
        setNotesLoadError((current) => current && current !== previousRenameError ? current : renameError);
        // 反向同步：表格自己的写盘（改单元格 / 表格内改视图）也要让外壳 summary、
        // 图墙、列表知道，否则它们的副本还停在写之前。
        publishCollectionContent({ indexPath: getCurrentFilePath(), notebookPath, content: result.content, envelope: result.envelope });
        return true;
      }
      if (!isCurrentSession(sequence, key)) return false;
      lastSaveFailureRef.current = result.status === 'conflict' ? 'conflict' : 'error';
      setSaveFailed(true);
      if (result.status === 'conflict') {
        logger.warn('save rejected', { reason: 'content-conflict' });
        toast.error(t('errors.ui.tableExternalChange'));
        pendingTableSyncRef.current = true;
        return false;
      }
      throw new Error(result.status === 'error' ? result.message : '表格文件已不存在');
    } catch (error) {
      if (!isCurrentSession(sequence, key)) return false;
      logger.error('save failed', { reason: error instanceof Error ? error.name : 'unknown' });
      lastSaveFailureRef.current = lastSaveFailureRef.current ?? 'error';
      setSaveFailed(true);
      toast.error(friendlyErrorMessage(error, t, 'errors.friendly.tableSave'));
      pendingTableSyncRef.current = true;
      return false;
    } finally {
      writeLocksRef.current.delete(lockKey);
      if (!keepSaving && isCurrentSession(sequence, key)) setSaving(false);
    }
  }, [checkRenamedReferences, getCurrentFilePath, isCurrentSession, load, notebookPath, sessionKey, setSaveFailed, setSaving, t]);

  /**
   * 离开表格前的一次 flush：先等正在进行的写盘，再按通用保存逻辑把上一次失败的
   * 写自动补一次。失败不该变成"必须手动保存才能切走"，用户点的是切换，不是保存。
   */
  const flush = useCallback(async () => {
    const sequence = loadSequenceRef.current;
    const saved = await saveBarrier.flush();
    if (saved) return sequence === loadSequenceRef.current && currentSessionKeyRef.current === sessionKey;
    if (sequence !== loadSequenceRef.current || currentSessionKeyRef.current !== sessionKey) return false;
    // 文件已被外部改写：采用磁盘内容，别拿着同一个旧 base 反复冲突。
    if (lastSaveFailureRef.current === 'conflict') {
      await load();
      return currentSessionKeyRef.current === sessionKey;
    }
    const pending = pendingWriteRef.current;
    if (!pending || pending.sequence !== sequence || savingRef.current) return false;
    return await save(pending.document, false, sequence);
  }, [load, save, saveBarrier, sessionKey]);

  const acceptContent = useCallback((content: string) => {
    if (currentSessionKeyRef.current !== sessionKey) return false;
    const source = sourceContentRef.current;
    if (source?.sessionKey === sessionKey && source.content === content) return true;
    const { document: parsed, domain } = parseTableSource(content);
    const next = normalizeTableSessionDocument(parsed);
    if (source?.sessionKey === sessionKey
      && (source.collection.id !== next.collection.id || source.collection.revision > next.collection.revision)) return false;
    if (expectedCollectionId && next.collection.id !== expectedCollectionId) return false;
    sourceContentRef.current = { sessionKey, content, domain, collection: next.collection };
    setDocument((current) => current ? { ...next,
      dataset: reuseCollectionValue(current.dataset, next.dataset),
      views: reuseCollectionValue(current.views, next.views),
    } : next);
    return true;
  }, [expectedCollectionId, sessionKey]);

  const collectionId = document?.collection.id;
  /** 保存在进行中收到的内容广播：保存结束（saving=false）后补采用一次。 */
  const pendingCollectionContentRef = useRef<{ key: string; content: string } | null>(null);

  /**
   * 本进程内别的入口改写了同一个集合文件（tab 条新增 / 改名 / 删除视图、属性面板、
   * 图墙筛选…）。网关已经把落盘内容广播出来了，就地采用即可 —— 不要再等刷新：
   * 否则 tab 已经切到「日历」，表格里还是旧视图，而且下一次保存会因为基线过期撞冲突。
   */
  useEffect(() => subscribeCollectionContent((change) => {
    if (!isSameCollectionFile(change.indexPath, getCurrentFilePath())) return;
    if (sourceContentRef.current?.content === change.content) return;
    if (savingRef.current) {
      pendingCollectionContentRef.current = { key: sessionKey, content: change.content };
      return;
    }
    acceptContent(change.content);
  }), [acceptContent, getCurrentFilePath, sessionKey]);
  useEffect(() => {
    if (saving) return;
    const pending = pendingCollectionContentRef.current;
    pendingCollectionContentRef.current = null;
    if (!pending || pending.key !== sessionKey) return;
    if (sourceContentRef.current?.content !== pending.content) acceptContent(pending.content);
  }, [acceptContent, saving, sessionKey]);

  useEffect(() => subscribe<{ notebookId: string; collectionId: string; relativePath: string }>('collection-changed', (event) => {
    if (event.notebookId !== resolvedNotebookId || event.collectionId !== collectionId || !notebookPath) return;
    // 同时刷新集合定义和笔记索引。独立表格的笔记放在隐藏目录中，文件 watcher
    // 不会单独发笔记路径事件；集合事件是新增记录后更新表格行数据的可靠通知。
    void syncNotes({ notebookId: event.notebookId, kind: 'query-invalidated', relativePath: null });
  }), [collectionId, notebookPath, resolvedNotebookId, syncNotes]);

  const stateIsCurrent = stateSessionKey === sessionKey;
  return {
    document: stateIsCurrent ? document : null,
    loadError: stateIsCurrent ? loadError : null,
    saving: stateIsCurrent ? saving : false,
    saveFailed: stateIsCurrent ? saveFailed : false,
    setSaving,
    reportSaveFailure,
    notes: stateIsCurrent ? notes : [],
    setNotes,
    resolvedNotebookId: stateIsCurrent ? resolvedNotebookId : notebookId,
    notesLoadError: stateIsCurrent ? notesLoadError : null,
    canRepairReferences: stateIsCurrent && (!notesLoadError || notesLoadError === renameErrorRef.current || notesLoadError === recoveryErrorRef.current),
    load,
    save,
    flush,
    acceptContent,
    isCurrentSession: isCurrentSessionForKey,
    loadSequenceRef,
    loadGeneration,
    pendingNotePropertiesRef,
    requestTableSync,
    requestTableReload,
  };
}
