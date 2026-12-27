'use client';

import type { SurfacePresentationUpdate } from '@features/workspace/public/surface-api';
import { getDocumentSession } from '../store/document-runtime-session';

import { useEffect, useCallback, useLayoutEffect, useRef, useMemo, useState } from 'react';
import {
  captureLatestDocumentContent,
  hasDocumentUnsavedChanges,
  saveDocumentContent,
} from '@features/document/store/document-session-service';
import { useDocumentStore } from '@features/document/store/document-store';
import { markDocumentOpenTrace } from '@/lib/document-open-perf';
import { pinFileDisplayId } from '@/lib/file-display-registry';
import {
  setDocumentEditorMode,
  useDocumentEditorMode,
} from '@features/document/store/document-editor-view-store';
import {
  documentIdentityFromFile,
  documentPropertyTargetId,
} from '@features/document/store/document-identity';
import { fileNameFromPath } from '@/lib/path';
import { pushHandler } from '@/lib/shortcuts';
import { getWorkspaceMemoState } from '@features/memo/public/workspace-api';
import { getDocumentResourceContext } from '@features/document/public/resource-context';
import { toast } from '@/lib/toast';
import { todos as todosApi } from '@platform/tauri/client';
import { files, product } from '@platform/tauri/client/desktop';
import { externalDocuments } from '@platform/tauri/client/memos';
import { notes } from '@platform/tauri/client/notes';
import { publishTodoDocumentTitleEdited, setTodoDocumentTitle, todoIdFromPath } from '@shared/lib/todo-document';
import { acceptBackgroundDocumentContent } from '@features/document/public/workspace-api';
import { markdownFilenameForTitle, renameMarkdownTitle } from '@features/document/use-cases/local-document-operations';
import {
  initialDocumentContainerState,
  type DocumentContainerProps,
} from '@features/document/components/session/types';
import { useDocumentContent } from '@features/document/components/session/use-document-content';
import { useDocumentAutosave } from '@features/document/components/session/use-document-autosave';
import { DocumentContentBoundary } from './session/document-content-boundary';
import { useDocumentMetainfo } from './session/use-document-metainfo';
import { useTodoDocumentTitleForEditor } from './session/use-todo-document-title';
import { useExternalDocumentChangeWatch } from '@features/document/components/session/use-external-document-change-watch';
import {
  LazyDocumentEditor,
  preloadDocumentEditor,
} from '@features/document/components/lazy-document-editor';
import { LazyCodeEditor } from '@features/document/components/lazy-code-editor';
import { MemoDocumentHeader } from '@features/document/components/memo-document-header';
import type {
  MemoTitleBodyNavigation,
  MemoTitleEditorHandle,
} from '@features/document/components/memo-title-editor';
import type { RenameDocumentTitle } from '@features/document/components/memo-title-session';
import type { MarkdownEditorHandle } from '@features/editor/markdown-editor';
import type { ClipboardSnapshot } from '@features/editor/extensions/paste-rules/clipboard';
import { useI18n } from '@/lib/i18n';
import { CenteredLoadingSpinner } from '@shared/ui/centered-loading-spinner';
import { WorkspaceEmptyState } from '@shared/ui/workspace-empty-state';
import { useWorkspaceFocusStore } from '@features/workspace/store/workspace-focus-store';
import { focusWorkspaceColumnFromEvent } from '@features/workspace/public/host-api';
import { getBuffer, subscribeDocumentBufferChanges } from '@features/document/store/buffer-registry';
import { documentIdentityKey } from '@features/document/store/document-identity';
import {
  expectExternalDocumentWrite,
  isExternalDocumentRenameInProgress,
} from '@features/document/store/external-document-operation';
import { rebaseActiveDocumentPath } from '@features/document/store/document-session-service';
import type { Editor } from '@tiptap/core';
import { replaceExternalDocumentPath } from '@features/workspace/public/note-navigation-api';
import { openDocumentLocalLink } from '@features/document/use-cases/open-document-local-link';
import {
  cancelAgentLocationRequest,
  consumeAgentLocationRequest,
  peekAgentLocationRequest,
  subscribeAgentLocationRequest,
} from '@features/document/use-cases/agent-location-navigation';

export function DocumentContainer({
  fileIdentity,
  transitionId = null,
  onMetainfoData,
  isExternalDocument = false,
  externalScopePath = null,
  externalEditorMode = 'code',
  searchPanelOpen = false,
  onSearchPanelOpenChange,
  findEnabled = true,
  documentSessionMode = 'main',
  workspaceHost,
  navigationViewId,
  readOnly: forcedReadOnly = false,
  initialFocus,
  onEditorReady,
  onSurfaceLifecycleReady,
  onContentStateChange,
  onFlushReady,
}: DocumentContainerProps) {
  // React's own share of the `navigation:store-set → container:initial-load-effect`
  // gap. Landing here quickly means the gap is rendering; landing here late means
  // the render was never scheduled, which is scheduler priority, not component cost.
  // Recorded once per transition: this component re-renders several times during
  // one open, and only the first render answers the scheduling question.
  const tracedOpenTransitionRef = useRef<number | null | undefined>(undefined);
  if (transitionId !== null && tracedOpenTransitionRef.current !== transitionId) {
    tracedOpenTransitionRef.current = transitionId;
    markDocumentOpenTrace(transitionId, 'container:render-start');
  }
  const filePath = fileIdentity.path;
  const searchPanelControlProps = onSearchPanelOpenChange
    ? { searchPanelOpen: searchPanelOpen ?? false, onSearchPanelOpenChange }
    : {};
  const displayId = fileIdentity.displayId;
  const { t } = useI18n();
  const hostId = workspaceHost ?? (documentSessionMode === 'isolated' ? 'column-2' : 'column-1');
  const locationViewId = navigationViewId ?? hostId;
  const focusedColumnId = useWorkspaceFocusStore((store) => store.focusedColumnId);
  const readOnly = forcedReadOnly || focusedColumnId !== hostId;
  // Property actions may activate this host on demand. Keep them available
  // while another host owns edit focus, but honor explicit/path-based read-only.
  const propertyActionsEnabled = !forcedReadOnly && (!isExternalDocument || Boolean(externalScopePath));
  const activatePropertyEditor = useCallback(() => {
    if (propertyActionsEnabled) useWorkspaceFocusStore.getState().focusColumn(hostId);
  }, [hostId, propertyActionsEnabled]);
  const containerRef = useRef<HTMLDivElement>(null);
  const resolvedExternalDisplayId = isExternalDocument ? displayId : null;
  const documentInstanceKey = useMemo(
    () => `md:${displayId}`,
    [displayId]
  );
  const documentIdentity = getDocumentSession(
    documentIdentityFromFile({ path: filePath, displayId }),
  ).identity;
  // Task documents display their task name instead of the stable id filename.
  const todoDocumentTitle = useTodoDocumentTitleForEditor(documentIdentity);
  // An open surface owns its runtime file identity. Reconciliation derives the
  // live set from the column stores, which still describe the old path while a
  // move (A → B) settles; reclaiming this identity would drop the load already
  // in flight and strand the editor on its skeleton. The release re-runs it.
  useEffect(() => pinFileDisplayId(displayId), [displayId]);
  const propertyTargetId = documentPropertyTargetId(displayId, hostId);
  const [propertyAreaHoverTargetId, setPropertyAreaHoverTargetId] = useState<string | null>(null);
  const propertyAreaHovered = propertyAreaHoverTargetId === propertyTargetId;
  const handlePropertyAreaHoverChange = useCallback((hovered: boolean) => {
    setPropertyAreaHoverTargetId((current) => {
      if (hovered) return propertyTargetId;
      return current === propertyTargetId ? null : current;
    });
  }, [propertyTargetId]);
  const editorMode = useDocumentEditorMode(hostId, documentIdentity);
  // Rich/source mode belongs to the open Markdown file identity. Non-Markdown
  // external files retain their independent CodeMirror presentation setting.
  const usesCodeEditor = isExternalDocument
    ? externalEditorMode === 'code' || editorMode === 'source'
    : editorMode === 'source';
  const loadedDocumentInstanceKeyRef = useRef<string | null>(null);
  const editorHandleRef = useRef<MarkdownEditorHandle | null>(null);
  // 编辑器懒加载完成后递增，驱动待消费的定位请求在 handle 就绪后重试，
  // 避免用固定计时器猜测加载状态。
  const [editorReadyTick, setEditorReadyTick] = useState(0);
  // Content readiness already decides whether this instance mounts, so the
  // mount needs no state of its own. Keeping only the editor's own report
  // removes the "allow mount" commit every open used to pay before paint.
  const [richEditorReadyFor, setRichEditorReadyFor] = useState<string | null>(null);
  const [codeEditorReadyFor, setCodeEditorReadyFor] = useState<string | null>(null);
  const titleEditorRef = useRef<MemoTitleEditorHandle | null>(null);
  const memoFilename = fileNameFromPath(filePath);
  const renameInProgressRef = useRef(false);
  const previousFilePathRef = useRef(filePath);
  const getCurrentFilePath = useCallback(() => documentIdentity.path, [documentIdentity]);
  const getAttachmentContext = useCallback(() => getDocumentResourceContext(documentIdentity.path), [documentIdentity]);
  const getAttachmentNotebookId = useCallback(() => getAttachmentContext().notebookId, [getAttachmentContext]);
  const imageScopePath = getAttachmentContext().rootPath ?? externalScopePath;
  const {
    state,
    setState,
    reloadDocument,
  } = useDocumentContent({
    identity: documentIdentity,
    externalScopePath,
    transitionId,
    isolatedSession: documentSessionMode === 'isolated',
  });

  const [, refreshMountSource] = useState(0);
  const shouldMountRichEditor = state.isLoaded && !state.isLoading && !state.error && !usesCodeEditor;
  /** Instance the surface may render; null keeps the skeleton in place. */
  const richEditorMountReadyFor = shouldMountRichEditor ? documentInstanceKey : null;
  const richEditorIsReady = richEditorMountReadyFor !== null
    && richEditorReadyFor === documentInstanceKey;
  const editorIsReady = state.isLoaded && !state.isLoading && !state.error
    && (usesCodeEditor ? codeEditorReadyFor === documentInstanceKey : richEditorIsReady);

  useLayoutEffect(() => {
    if (!editorIsReady || !findEnabled || focusedColumnId !== hostId || !editorHandleRef.current?.openFind) return;
    return pushHandler('editor.find', () => editorHandleRef.current?.openFind?.() ?? false, {
      isActive: () => {
        const container = containerRef.current;
        if (useWorkspaceFocusStore.getState().focusedColumnId !== hostId
          || !container?.getClientRects().length || container.closest('[inert], [aria-hidden="true"]')) return false;
        const modals = container.ownerDocument.querySelectorAll<HTMLElement>(
          '[aria-modal="true"], dialog[open], [data-flowix-surface="command-dialog"]',
        );
        return !Array.from(modals).some(modal =>
          !modal.contains(container) && modal.getClientRects().length > 0 && !modal.closest('[aria-hidden="true"], [inert]'));
      },
    });
  }, [editorIsReady, findEnabled, focusedColumnId, hostId]);

  useEffect(() => {
    if (!onContentStateChange) return;
    if (state.error) {
      const retry = () => reloadDocument(filePath, { showLoading: true });
      if (isExternalDocument && /\.(?:md|markdown)$/i.test(filePath)
        && state.errorKind === 'missing-note') {
        onContentStateChange({ status: 'missing-note', path: filePath, retry });
      } else {
        onContentStateChange({ status: 'error', message: state.error, retry });
      }
    } else if (!state.isLoaded) {
      onContentStateChange({ status: 'loading', retainContent: true });
    } else if (!editorIsReady) {
      // Body applied: the surface may drop its cover while the editor mounts.
      onContentStateChange({ status: 'painting' });
    } else {
      onContentStateChange({ status: 'ready' });
    }
  }, [editorIsReady, filePath, isExternalDocument, onContentStateChange, reloadDocument, state.error, state.errorKind, state.isLoaded]);

  useEffect(() => {
    if (!filePath) return;
    const revealPendingLocation = () => {
      if (state.error) {
        const pending = peekAgentLocationRequest(filePath);
        if (pending?.host === hostId && pending.viewId === locationViewId) {
          cancelAgentLocationRequest(filePath, pending.id);
        }
        return;
      }
      const request = peekAgentLocationRequest(filePath);
      if (!request || request.host !== hostId || request.viewId !== locationViewId
        || (!request.location && !request.anchor)) return;
      if (!state.isLoaded) return;
      if (!usesCodeEditor) {
        if (!request.location && request.anchor) {
          // Heading anchors are semantic (GitHub slug): reveal in the rich
          // text view without forcing source mode.
          const found = editorHandleRef.current?.revealHeadingAnchor?.(request.anchor);
          if (found === null || found === undefined) return;
          consumeAgentLocationRequest(filePath, request.id);
          if (!found) toast.info(t('document.file.anchorNotFound'));
          return;
        }
        // Agent links refer to source lines. Rich Markdown positions have no
        // stable one-to-one mapping, so switch this document surface to source.
        setDocumentEditorMode(hostId, documentIdentity, 'source');
        return;
      }
      if (request.location) {
        const result = editorHandleRef.current?.revealSourceLocation?.(request.location);
        if (!result) return;
        consumeAgentLocationRequest(filePath, request.id);
        if (result.clamped) toast.info(t('document.file.locationClamped'));
        return;
      }
      const found = request.anchor
        ? editorHandleRef.current?.revealSourceAnchor?.(request.anchor)
        : null;
      if (found === null || found === undefined) return;
      consumeAgentLocationRequest(filePath, request.id);
      if (!found) toast.info(t('document.file.anchorNotFound'));
    };
    revealPendingLocation();
    return subscribeAgentLocationRequest(filePath, revealPendingLocation);
  }, [documentIdentity, filePath, hostId, locationViewId, state.error, state.isLoaded, t, usesCodeEditor, editorReadyTick]);

  useEffect(() => () => {
    const request = peekAgentLocationRequest(filePath);
    if (request?.viewId === locationViewId) cancelAgentLocationRequest(filePath, request.id);
  }, [filePath, locationViewId]);

  useEffect(() => {
    if (!state.isLoaded || state.updatedAtDate || !filePath) return;
    let cancelled = false;
    void notes.modifiedAt(filePath).then((modifiedAt) => {
      if (cancelled || !modifiedAt) return;
      setState((previous) => previous.updatedAtDate ? previous : {
        ...previous,
        updatedAtDate: new Date(modifiedAt),
      });
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [filePath, state.isLoaded, state.updatedAtDate, setState]);

  useEffect(() => {
    const key = documentIdentityKey(documentIdentity);
    let cancelled = false;
    let savedRevision = getBuffer(documentIdentity)?.savedRevision ?? -1;
    let request = 0;
    const unsubscribe = subscribeDocumentBufferChanges((identity, reason) => {
      if (documentIdentityKey(identity) !== key) return;
      if (reason !== 'save_settled' && reason !== 'merged') return;
      const revision = getBuffer(documentIdentity)?.savedRevision ?? -1;
      // Recovery protection also emits save_settled; only a canonical save
      // can change the file's modification time.
      if (revision <= savedRevision) return;
      savedRevision = revision;
      const currentRequest = ++request;
      void notes.modifiedAt(filePath).then((modifiedAt) => {
        if (!cancelled && currentRequest === request && modifiedAt) {
          setState((previous) => previous.updatedAtDate?.getTime() === new Date(modifiedAt).getTime()
            ? previous : { ...previous, updatedAtDate: new Date(modifiedAt) });
        }
      }).catch(() => undefined);
    });
    return () => { cancelled = true; unsubscribe(); };
  }, [documentIdentity, filePath, setState]);

  useEffect(() => {
    if (usesCodeEditor) onEditorReady?.(null);
    return () => onEditorReady?.(null);
  }, [onEditorReady, usesCodeEditor]);

  useEffect(() => {
    if (
      transitionId === null
      || usesCodeEditor
    ) {
      return;
    }
    preloadDocumentEditor();
  }, [transitionId, usesCodeEditor]);
  const flushPendingEditorChanges = useCallback(() => {
    return editorHandleRef.current?.flushPendingChanges() ?? null;
  }, []);
  const handleEditorScroll = useCallback((scrollTop: number) => {
    const isScrolled = scrollTop > 90;
    setState((prev) => (
      prev.isScrolled === isScrolled
        ? prev
        : { ...prev, isScrolled }
    ));
  }, [setState]);

  const handleMoveTitleToBody = useCallback(({
    trailingContent,
    insertEmptyLine,
  }: MemoTitleBodyNavigation) => {
    if (!insertEmptyLine) {
      editorHandleRef.current?.focusStart?.();
      return;
    }
    const moveToBody = () => editorHandleRef.current?.moveTitleToBody?.(trailingContent ?? '');
    if (isExternalDocument) requestAnimationFrame(moveToBody);
    else moveToBody();
  }, [isExternalDocument]);

  const handlePasteTitleContentToBody = useCallback((snapshot: ClipboardSnapshot) => {
    editorHandleRef.current?.pasteToBody?.(snapshot);
  }, []);

  const handleToggleEditorMode = useCallback(() => {
    if (isExternalDocument && externalEditorMode !== 'markdown') return;
    captureLatestDocumentContent(documentIdentity, hostId);
    setDocumentEditorMode(
      hostId,
      documentIdentity,
      editorMode === 'source' ? 'rich' : 'source',
    );
  }, [documentIdentity, editorMode, externalEditorMode, hostId, isExternalDocument]);

  const {
    clearSaveTimer,
    flushDocument,
    discardDocument,
    handleChange,
    handleDirty,
  } = useDocumentAutosave({
    identity: documentIdentity,
    externalScopePath,
    flushPendingContent: flushPendingEditorChanges,
    hostId,
    isActive: () => !forcedReadOnly && useWorkspaceFocusStore.getState().focusedColumnId === hostId,
  });

  const commitExternalTitle = useCallback(async (
    requestedTitle: string,
    expectedFilename: string,
    options?: { expectBodyMutation?: boolean },
  ): Promise<string | null> => {
    if (
      renameInProgressRef.current
      || (resolvedExternalDisplayId && isExternalDocumentRenameInProgress(resolvedExternalDisplayId))
      || !isExternalDocument
      || externalEditorMode !== 'markdown'
      || !externalScopePath
      || !resolvedExternalDisplayId
    ) return null;

    const currentPath = getCurrentFilePath();
    if (todoIdFromPath(currentPath)) return null;
    const currentFilename = fileNameFromPath(currentPath);
    if (currentFilename !== expectedFilename) {
      throw new Error(t('document.save.externalChanged'));
    }

    const nextFilename = markdownFilenameForTitle(currentPath, requestedTitle);
    if (!nextFilename) return null;
    if (nextFilename === currentFilename) {
      if (options?.expectBodyMutation) expectExternalDocumentWrite(currentPath);
      return currentFilename;
    }

    renameInProgressRef.current = true;
    try {
      if (
        getCurrentFilePath() !== currentPath
        || isExternalDocumentRenameInProgress(resolvedExternalDisplayId)
      ) return null;

      // Keep editing live. The shared operation coordinates open buffers,
      // performs the scoped rename, and publishes the new path before unlock.
      const notebookId = getAttachmentNotebookId();
      const result = await renameMarkdownTitle({
        path: currentPath,
        title: requestedTitle,
        scopePath: externalScopePath,
        notebook: getWorkspaceMemoState().notebooks.find(notebook => notebook.id === notebookId) ?? null,
        displayId: resolvedExternalDisplayId,
        expectFollowupWrite: options?.expectBodyMutation,
        onPathChanged: (oldPath, newPath) => replaceExternalDocumentPath(resolvedExternalDisplayId, oldPath, newPath),
      });
      return result?.filename ?? null;
    } finally {
      renameInProgressRef.current = false;
    }
  }, [
    externalEditorMode,
    externalScopePath,
    getAttachmentNotebookId,
    isExternalDocument,
    resolvedExternalDisplayId,
    t,
  ]);

  const commitTaskTitle = useCallback(async (requestedTitle: string): Promise<string | null> => {
    const currentPath = getCurrentFilePath();
    const todoId = todoIdFromPath(currentPath);
    const notebookId = getAttachmentNotebookId();
    const { rootPath } = getAttachmentContext();
    if (!todoId || !notebookId || !rootPath) return null;
    const title = requestedTitle.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!title) return null;
    // The task update rewrites the document from the database row, so flush
    // any live body draft first; otherwise the stale disk copy would win.
    const pending = flushPendingEditorChanges();
    const buffer = getBuffer(documentIdentity);
    const content = pending ?? buffer?.content;
    if (content !== undefined && (pending !== null || hasDocumentUnsavedChanges(documentIdentity))) {
      const saved = await saveDocumentContent({
        identity: documentIdentity,
        path: currentPath,
        content,
        scopePath: externalScopePath,
        force: true,
      });
      if (!saved) return null;
    }
    try {
      const saved = await todosApi.update(notebookId, todoId, { title });
      setTodoDocumentTitle(currentPath, saved.title);
      publishTodoDocumentTitleEdited(currentPath);
      const nextContent = await externalDocuments.read(currentPath, rootPath);
      acceptBackgroundDocumentContent(currentPath, nextContent);
      return saved.title;
    } catch {
      return null;
    }
  }, [
    documentIdentity,
    externalScopePath,
    flushPendingEditorChanges,
    getAttachmentContext,
    getAttachmentNotebookId,
    getCurrentFilePath,
  ]);

  useEffect(() => {
    const key = documentIdentityKey(documentIdentity);
    const unsubscribeBuffer = subscribeDocumentBufferChanges((identity) => {
      if (documentIdentityKey(identity) !== key) return;
      // While an editor is mounting, another surface can publish newer text.
      // Once mounted, its content boundary owns all live text notifications.
      if (!editorHandleRef.current) refreshMountSource((version) => version + 1);
    });
    const unsubscribeFocus = useWorkspaceFocusStore.subscribe((next, previous) => {
      if (previous.focusedColumnId === hostId && next.focusedColumnId !== hostId) {
        // Finish composition and publish the outgoing editor before React
        // enables the incoming surface. Disk persistence remains debounced.
        const active = document.activeElement;
        if (active instanceof HTMLElement && containerRef.current?.contains(active)) active.blur();
        editorHandleRef.current?.commitPropertyDraft?.();
        captureLatestDocumentContent(documentIdentity, hostId);
      }
    });
    return () => {
      unsubscribeBuffer();
      unsubscribeFocus();
    };
  }, [documentIdentity, hostId]);

  useEffect(() => {
    onFlushReady?.(flushDocument, discardDocument);
    return () => onFlushReady?.(null, null);
  }, [discardDocument, flushDocument, onFlushReady]);
  useEffect(() => {
    if (!editorIsReady) return;
    let active = true;
    onSurfaceLifecycleReady?.({
      status: 'ready', flush: flushDocument, discard: discardDocument,
      focus: (target = 'body') => {
        if (!active || !containerRef.current?.getClientRects().length) return false;
        const focus = target === 'title'
          ? titleEditorRef.current?.focusEnd
          : editorHandleRef.current?.focusStart;
        if (!focus) return false;
        useWorkspaceFocusStore.getState().focusColumn(hostId);
        requestAnimationFrame(() => {
          if (active && containerRef.current?.isConnected
            && useWorkspaceFocusStore.getState().focusedColumnId === hostId) {
            if (target === 'title') titleEditorRef.current?.focusEnd();
            else editorHandleRef.current?.focusStart?.();
          }
        });
        return true;
      },
    });
    return () => {
      active = false;
      onSurfaceLifecycleReady?.(null);
    };
  }, [discardDocument, editorIsReady, flushDocument, hostId, onSurfaceLifecycleReady]);
  useEffect(() => {
    if (!filePath) {
      setState(initialDocumentContainerState);
      return;
    }

    // 拆「navigation→content load」空窗：本 effect 是挂载后首个内容加载触发点，
    // 与 navigation:external-start 的差值 = openExternalDocument 余量 + React
    // 渲染 + container 挂载；与 reloadDocument:start 的差值 ≈ 0。
    markDocumentOpenTrace(transitionId, 'container:initial-load-effect');
    const loadedDocumentInstanceKey = loadedDocumentInstanceKeyRef.current;
    const instanceKeyChanged = loadedDocumentInstanceKey !== documentInstanceKey;
    const pathChanged = previousFilePathRef.current !== filePath;
    previousFilePathRef.current = filePath;
    loadedDocumentInstanceKeyRef.current = documentInstanceKey;

    // A path is an attribute of this session, never an editor lifecycle key.
    // Actual external content changes arrive through the content watchers.
    if (!instanceKeyChanged) {
      rebaseActiveDocumentPath(documentIdentity, filePath);
      if (pathChanged) {
        if (state.isLoading) return;
        if (state.error || !state.isLoaded) {
          reloadDocument(filePath, {
            preservePending: hasDocumentUnsavedChanges(documentIdentity),
            showLoading: true,
          });
          return;
        }
      }
      if (documentSessionMode !== 'isolated' && transitionId !== null) {
        useDocumentStore.getState().finishDocumentTransition(transitionId);
      }
      return;
    }

    reloadDocument(filePath, {
      // A second surface for the same identity shares this buffer. Preserve
      // its live draft instead of replacing it with the disk snapshot.
      preservePending: hasDocumentUnsavedChanges(documentIdentity),
      showLoading: true,
    });
  }, [filePath, documentIdentity, documentInstanceKey, documentSessionMode, isExternalDocument, reloadDocument, clearSaveTimer]);

  useExternalDocumentChangeWatch({
    filePath,
    identity: documentIdentity,
    scopePath: externalScopePath,
    clearSaveTimer,
    reloadDocument,
  });

  const metadata = useMemo(() => ({
    createdAt: state.createdAt, updatedAt: state.updatedAt,
    isFavorited: state.isFavorited, frontmatterMeta: state.frontmatterMeta,
  }), [state.createdAt, state.updatedAt, state.isFavorited, state.frontmatterMeta]);
  useDocumentMetainfo({
    identity: documentIdentity,
    loaded: state.isLoaded && Boolean(filePath),
    active: focusedColumnId === hostId,
    metadata,
    onMetainfoData,
  });

  if (!filePath) {
    return <WorkspaceEmptyState tone="document" message={t('shell.emptyDocument')} />;
  }

  if (state.error) {
    return <WorkspaceEmptyState tone="document" message={state.error} />;
  }

  const hasMarkdownTitle = isExternalDocument && externalEditorMode === 'markdown';
  const isTodoDocument = todoIdFromPath(filePath) !== null;
  const renameTitle: RenameDocumentTitle = commitExternalTitle;
  const documentHeader = hasMarkdownTitle ? (
    <MemoDocumentHeader
      titleRef={titleEditorRef}
      displayId={displayId}
      filename={memoFilename}
      displayTitle={todoDocumentTitle}
      onTaskTitleCommit={isTodoDocument ? commitTaskTitle : undefined}
      filePath={filePath}
      renameTitle={renameTitle}
      updatedAt={state.updatedAtDate}
      editable={
        !readOnly
        && (!isExternalDocument || Boolean(externalScopePath))
      }
      propertyActionsEnabled={propertyActionsEnabled}
      workspaceHost={hostId}
      onActivateProperties={activatePropertyEditor}
      autoFocus={initialFocus === 'title'}
      sourceMode={usesCodeEditor}
      showPropertiesToggle
      propertyAreaHovered={propertyAreaHovered}
      allowReadOnlyBoundaryNavigation
      onMoveToBody={handleMoveTitleToBody}
      onPasteToBody={handlePasteTitleContentToBody}
    />
  ) : null;

  return (
    <div
      ref={containerRef}
      data-document-session-mode={documentSessionMode}
      onFocusCapture={(event) => focusWorkspaceColumnFromEvent(event, hostId)}
      onPointerDownCapture={(event) => focusWorkspaceColumnFromEvent(event, hostId)}
      className="document-container h-full w-full min-w-0 flex flex-col bg-transparent relative overflow-hidden"
    >
      <div className="relative flex-1 min-h-0 min-w-0 overflow-hidden">
        {!onContentStateChange && !state.error && !editorIsReady && (
          <CenteredLoadingSpinner className="pointer-events-none absolute inset-0 z-10" />
        )}
        <DocumentContentBoundary identity={documentIdentity}>{(content) => <>
        {state.isLoaded && !state.isLoading && usesCodeEditor && (
          <LazyCodeEditor
            ref={editorHandleRef}
            key={documentInstanceKey}
            filePath={filePath}
            content={content}
            editable={!readOnly}
            findManagedByDocument
            onChange={handleChange}
            autoFocus={initialFocus === 'body'}
            onEditorScroll={handleEditorScroll}
            onEditingFinished={flushPendingEditorChanges}
            onReadyChange={(ready) => {
              setCodeEditorReadyFor((current) => ready
                ? documentInstanceKey : current === documentInstanceKey ? null : current);
            }}
            scrollHeader={documentHeader ?? undefined}
            {...searchPanelControlProps}
          />
        )}
        {shouldMountRichEditor && (
          <LazyDocumentEditor
            ownerPath={documentIdentity.path}
            getAttachmentContext={getAttachmentContext}
            propertyTargetId={propertyTargetId}
            onPropertyAreaHoverChange={handlePropertyAreaHoverChange}
            onViewSourceMode={handleToggleEditorMode}
            transitionId={transitionId}
            ref={editorHandleRef}
            key={documentInstanceKey}
            // 编辑器实例按宿主列常驻：切文档只换内容与挂载点，不重建 Editor。
            // 隔离会话（预览）可能与主列共用 hostId，保持每次新建/销毁的原行为。
            residentKey={documentSessionMode === 'isolated' ? undefined : hostId}
            documentKey={documentInstanceKey}
            content={content}
            header={documentHeader}
            editable={!readOnly}
            findManagedByDocument
            onDirty={handleDirty}
            onChange={(content) => {
              handleChange(content);
            }}
            className=""
            onEditorScroll={handleEditorScroll}
            onEditingFinished={() => {
              flushPendingEditorChanges();
            }}
            onFocusTitle={() => {
              titleEditorRef.current?.focusEnd();
            }}
            onAppendToTitle={(title) => {
              return titleEditorRef.current?.appendBodyLine(title) ?? false;
            }}
            autoFocus={initialFocus === 'body'}
            {...searchPanelControlProps}
            onBeforeCreate={(editor: Editor) => {
              onEditorReady?.(editor);
              setRichEditorReadyFor(documentInstanceKey);
              setEditorReadyTick((tick) => tick + 1);
            }}
            imageContext={{
              documentPath: filePath,
              scopePath: imageScopePath,
              readImage: (path, scopePath) => files.readImage(path, scopePath),
            }}
            linkContext={{
              documentPath: filePath,
              openLocalPath: (target) => openDocumentLocalLink(target, externalScopePath, filePath),
            }}
          />
        )}
        </>}</DocumentContentBoundary>
      </div>
    </div>
  );
}

export function UnavailableFileView({
  filePath,
  openContainingFolder = false,
  scopePath,
  reportPresentation,
}: {
  filePath: string;
  openContainingFolder?: boolean;
  scopePath?: string | null;
  reportPresentation?: (update: SurfacePresentationUpdate) => void;
}) {
  const { t } = useI18n();
  const filename = filePath.split(/[\\/]/).filter(Boolean).pop() ?? filePath;
  const reveal = useCallback(async () => {
    try { await product.revealInFileManager(filePath); }
    catch { toast.error(t('memo.fileTree.openFailed')); }
  }, [filePath, t]);
  const openDefault = useCallback(async () => {
    try { await externalDocuments.openWithDefaultApp(filePath, scopePath); }
    catch { toast.error(t('errors.friendly.externalOpen')); }
  }, [filePath, scopePath, t]);
  useEffect(() => {
    const actions = [{ id: 'reveal', label: { key: openContainingFolder ? 'document.file.openContainingFolder' : 'document.file.reveal' }, enabled: true, run: reveal }];
    if (openContainingFolder) actions.push({ id: 'open-default', label: { key: 'document.file.openWithDefaultApp' }, enabled: true, run: openDefault });
    reportPresentation?.({ title: filename, actions,
      state: { status: 'unavailable', reason: 'unsupported', message: { key: 'document.file.unavailable', fallbackText: filename }, actions } });
  }, [filename, openContainingFolder, openDefault, reportPresentation, reveal]);
  if (reportPresentation) return null;

  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-3 px-6 text-sm text-[var(--muted-foreground)]">
      <span className="max-w-full truncate text-[var(--foreground)]" title={filename}>{filename}</span>
      <span>{t('document.file.unavailable')}</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => { void reveal(); }}
          className="inline-flex h-8 items-center rounded-lg border border-[var(--border)] px-3 text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
        >
          {t(openContainingFolder ? 'document.file.openContainingFolder' : 'document.file.reveal')}
        </button>
        {openContainingFolder && (
          <button
            type="button"
            onClick={() => { void openDefault(); }}
            className="inline-flex h-8 items-center rounded-lg border border-[var(--border)] px-3 text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
          >
            {t('document.file.openWithDefaultApp')}
          </button>
        )}
      </div>
    </div>
  );
}
