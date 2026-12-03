'use client';

import { NotebookDocumentCreateDialog, type NotebookDocumentCreateRequest } from './notebook-document-create-dialog';

import { useColumnNavigation, columnTarget } from '@features/workspace/public/column-navigation-api';
import {
  fileNameFromPath,
  notebookRelativeDirectoryPath,
  parentDirectoryPath,
} from '@/lib/path';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  composeMemoListCondition,
  useNoteStore,
} from '@features/memo/store/note-store';
import { useCustomFilterStore } from '@features/memo/store/custom-filter-store';
import { useTagStore } from '@features/memo/store/tag-store';
import { useMemoInsertAnimation } from '@features/memo/hooks/use-memo-insert-animation';
import { MemoListDataLoader } from '@features/memo/components/memo-list-data-loader';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { Button } from '@shared/ui/button';
import { FileTreeLoadingSkeleton } from '@shared/ui/file-tree-loading-skeleton';
import { ListSurfaceLoadingState, ListSurfaceViewport } from '@shared/ui/list-surface';
import { openNotebookNote } from '@features/memo/use-cases/open-notebook-note';
import { useI18n } from '@/lib/i18n';
import { describeError } from '@/lib/friendly-error-message';
import {
  useMemoListViewPreference,
} from '@features/preferences/public/runtime-api';
import { createLogger } from '@/lib/logger';
import { orderNoteTemplates } from '@/lib/note-template-order';
import { files as fileApi, notes as noteApi, type NoteTemplate } from '@platform/tauri/client';
import type { AgentTypeKey } from '@/types/agent';
import { useAgentRuntimeStore } from '@features/agent/store/agent-runtime-store';
import { useNewConversationAgentSelection } from '@features/agent/hooks/use-new-conversation-agent-selection';
import {
  createAndOpenAgentConversation,
} from '@features/agent/public/new-conversation-api';
import type { TableViewType } from '@features/multidimensional-table/public/create-api';

import { COLOR_LABEL_KEYS } from './memo-list/color-filter-submenu';
import { NotebookFolderView } from './notebook-folder-view';
import { MemoListCardsContent } from './memo-list/memo-list-cards-content';
import { useMemoListLoadController } from './memo-list/use-memo-list-load-controller';
import { useMemoListNotebookMetadata } from './memo-list/use-memo-list-notebook-metadata';
import { useMemoListCreationActions } from './memo-list/use-memo-list-creation-actions';
import { MemoListHeader } from './memo-list/memo-list-header';
import { useNotebookDefaultCreateFolder } from './memo-list/use-notebook-default-create-folder';
const logger = createLogger('memo-list');

interface MemoListProps {
  /** Keep the memo list mounted while the middle column shows conversations. */
  isActive?: boolean;
  dataLoadingEnabled?: boolean;
}

interface OpenCreateTableDialogRequest {
  notebookId: string;
  onCreated?: (selection: { relativePath: string; collectionId: string; viewId: string }) => void | Promise<void>;
}

interface OpenNotebookDocumentCreateDialogRequest {
  notebookId: string;
  kind: NotebookDocumentCreateRequest['kind'];
  viewType?: TableViewType;
}

export function MemoList({
  isActive = true,
  dataLoadingEnabled = true,
}: MemoListProps) {
  const { t } = useI18n();
  const { registerCard, prepareForInsert, onListRendered } = useMemoInsertAnimation();
  const memoListView = useMemoListViewPreference();
  const selectedNotebook = useNoteStore((s) => s.selectedNotebook);
  const showFolderView = memoListView === 'folders' && Boolean(selectedNotebook);
  const NotebookLoadingState = memoListView === 'folders' ? FileTreeLoadingSkeleton : ListSurfaceLoadingState;
  const [createTypeMenuOpen, setCreateTypeMenuOpen] = useState(false);
  const [repositoriesPageOpen, setRepositoriesPageOpen] = useState(false);
  const [createViewsExpanded, setCreateViewsExpanded] = useState(false);
  const [documentCreateRequest, setDocumentCreateRequest] = useState<NotebookDocumentCreateRequest | null>(null);
  const [createTemplates, setCreateTemplates] = useState<NoteTemplate[]>([]);
  // A stale Zustand snapshot can survive a Vite HMR update with this field
  // missing even though the current store initializer provides an empty map.
  const refreshAgentRuntimeIfStale = useAgentRuntimeStore((s) => s.refreshIfStale);
  const activeFilter = useNoteStore((s) => s.activeFilter);
  const activePluginId = useNoteStore((s) => s.activePluginId);
  const activeCustomFilterId = useNoteStore((s) => s.activeCustomFilterId);
  const dataConditionBase = useNoteStore(s => s.dataConditionsByNotebook?.[selectedNotebook?.id ?? ''] ?? null);
  const locationPath = useNoteStore(s => s.memoListLocationByNotebook?.[selectedNotebook?.id ?? ''] ?? null);
  const dataCondition = useMemo(
    () => composeMemoListCondition(dataConditionBase, locationPath),
    [dataConditionBase, locationPath],
  );
  const loadNotebookFilters = useCustomFilterStore((s) => s.loadNotebookFilters);
  const activeSort = useNoteStore((s) => s.activeSort);
  const colorFilter = useNoteStore((s) => s.colorFilter);
  const activeCustomFilter = useCustomFilterStore((s) => (
    activeCustomFilterId
      ? s.filtersByNotebook[selectedNotebook?.id ?? '']?.find((filter) => filter.id === activeCustomFilterId) ?? null
      : null
  ));
  const startupPhase = useNoteStore((s) => s.startupPhase);
  const startupError = useNoteStore((s) => s.startupError);
  const selectedNotebookId = selectedNotebook?.id;
  const initialMemoQueryKey = useNoteStore((s) => s.initialMemoQueryKey);
  const memoListQueryKey = useNoteStore((s) => s.memoListQueryKey);
  const memoListRefreshTrigger = useNoteStore((s) => s.memoListRefreshTrigger);
  const refreshTrigger = useNoteStore((s) => (
    isActive && !showFolderView ? s.refreshTrigger : 0
  ));
  const setActiveFilter = useNoteStore((s) => s.setActiveFilter);
  const setActiveSort = useNoteStore((s) => s.setActiveSort);
  const setColorFilter = useNoteStore((s) => s.setColorFilter);
  const triggerMemoListRefresh = useNoteStore((s) => s.triggerMemoListRefresh);
  const loadNotes = useNoteStore((s) => s.loadNotes);
  const loadMoreMemos = useNoteStore((s) => s.loadMoreMemos);
  const memoListHasMore = useNoteStore((s) => s.memoListHasMore);
  const memoListLoadingMore = useNoteStore((s) => s.memoListLoadingMore);
  const handleCreateTypeMenuOpenChange = useCallback((open: boolean) => {
    setCreateTypeMenuOpen(open);
    if (!open) setCreateViewsExpanded(false);
  }, []);
  useEffect(() => {
    const handleOpenCreateTableDialog = (event: Event) => {
      const requestEvent = event as CustomEvent<OpenCreateTableDialogRequest>;
      const notebook = useNoteStore.getState().notebooks.find((entry) => entry.id === requestEvent.detail?.notebookId);
      if (!notebook || notebook.missing) return;
      requestEvent.preventDefault();
      setDocumentCreateRequest({
        kind: 'table', notebook,
        parentFolder: async () => {
          // Follow the currently browsed main-column folder; fall back to the
          // notebook's default note folder, then the root.
          const target = columnTarget(0);
          if (target.kind === 'folder-collection' && (!target.notebookId || target.notebookId === notebook.id)) {
            return notebookRelativeDirectoryPath(notebook.path, target.folderPath);
          }
          if ((target.kind === 'collection' || target.kind === 'table' || target.kind === 'media-library')
            && (!target.notebookId || target.notebookId === notebook.id)) {
            const parentPath = parentDirectoryPath(target.filePath, notebook.path);
            return notebookRelativeDirectoryPath(notebook.path, parentPath);
          }
          return (await fileApi.getNotebookViewPreferences(notebook.path)).defaultCreateFolder;
        },
        onTableCreated: requestEvent.detail.onCreated,
      });
    };
    window.addEventListener('flowix:open-create-table-dialog', handleOpenCreateTableDialog);
    return () => window.removeEventListener('flowix:open-create-table-dialog', handleOpenCreateTableDialog);
  }, []);
  const newConversationSelection = useNewConversationAgentSelection();
  useEffect(() => {
    if (createTypeMenuOpen && memoListView === 'folders') void refreshAgentRuntimeIfStale();
  }, [createTypeMenuOpen, memoListView, refreshAgentRuntimeIfStale]);
  useEffect(() => {
    if (!createTypeMenuOpen) return;
    let cancelled = false;
    void noteApi.listTemplates()
      .then((templates) => {
        if (!cancelled) setCreateTemplates(orderNoteTemplates(templates).slice(0, 5));
      })
      .catch((error) => {
        if (!cancelled) logger.warn('load note templates for create menu failed', { error });
      });
    return () => {
      cancelled = true;
    };
  }, [createTypeMenuOpen]);
  useEffect(() => {
    if (selectedNotebookId) void loadNotebookFilters(selectedNotebookId);
  }, [loadNotebookFilters, selectedNotebookId]);
  const selectedTagId = useTagStore((s) => s.selectedTagId);
  const {
    defaultCreateFolder,
    defaultCreateFolderReady,
    handleSetDefaultCreateFolder,
    handleSaveDefaultCreateFolder,
  } = useNotebookDefaultCreateFolder(selectedNotebook);
  const handleFolderDefaultCreateFolderChange = useCallback((folderPath: string) => {
    void handleSetDefaultCreateFolder(folderPath);
  }, [handleSetDefaultCreateFolder]);
  const activeTagId = activeFilter === 'tagged' ? selectedTagId : null;
  const setSelectedTagId = useTagStore((s) => s.setSelectedTagId);
  const {
    currentMemoListQueryKey,
    currentMemoListError,
    hasCurrentMemoListData,
    indexFailed,
    setIsMemoListLoading,
    setLoadedMemoListQueryKey,
    showMemoListLoading,
    skipInitialNotebookLoading,
    skipMemoListLoading,
    handleRetryStartup,
    handleMemoListLoadError,
    handleMemoListLoadStart,
    handleMemoListLoadSuccess,
    handleLoadMoreMemos,
    handleRetryMemoListMore,
    retryIndexOrList,
  } = useMemoListLoadController({
    selectedNotebookId,
    startupPhase,
    activeFilter,
    activeSort,
    activeTagId,
    colorFilter,
    activePluginId,
    activeCustomFilterId,
    dataCondition,
    memoListQueryKey,
    loadMoreMemos,
    triggerMemoListRefresh,
  });
  const tagMap = useMemoListNotebookMetadata({
    isActive: isActive && !showFolderView,
    startupPhase,
    refreshTrigger,
    selectedNotebookId,
    setIsMemoListLoading,
    setLoadedMemoListQueryKey,
  });
  const mainTargetParentPath = useColumnNavigation(0, (navigation) => {
    if (!selectedNotebook) return null;
    // The committed main-column target is the implicit destination for tree creation.
    // Fall back to the notebook preference when the main column has no in-notebook target.
    const target = navigation.current?.target ?? { kind: 'empty' };
    let parentPath: string | null = null;

    if (target.kind === 'folder-collection' && target.notebookId === selectedNotebook.id) {
      parentPath = target.folderPath;
    } else if (
      (target.kind === 'collection' || target.kind === 'table' || target.kind === 'media-library')
      && (!target.notebookId || target.notebookId === selectedNotebook.id)
    ) {
      parentPath = parentDirectoryPath(target.filePath, selectedNotebook.path);
    } else if (target.kind === 'external') {
      parentPath = parentDirectoryPath(target.path, selectedNotebook.path);
    } else if (target.kind === 'media') {
      parentPath = parentDirectoryPath(target.filePath, selectedNotebook.path);
    }

    if (parentPath === null) return null;
    return notebookRelativeDirectoryPath(selectedNotebook.path, parentPath) === null
      ? null
      : parentPath;
  });
  const {
    isCreatingMemo,
    createdCardRevealKey,
    handleCreatedCardRevealed,
    handleCreateMemo,
    handleCreateNoteInFolder,
  } = useMemoListCreationActions({
    notebook: selectedNotebook,
    activeFilter,
    activeTagId,
    activeCustomFilterId,
    activeCustomFilter,
    folderMode: memoListView === 'folders',
    mainTargetParentPath,
    dataCondition,
    colorFilter,
    loadNotebookFilters,
    setActiveFilter,
    setSelectedTagId,
    prepareForInsert,
  });
  const [notebookDropdownOpen, setNotebookDropdownOpen] = useState(false);
  const [sortSubmenuOpen, setSortSubmenuOpen] = useState(false);
  const [createFolderRequest, setCreateFolderRequest] = useState<{
    id: number;
    parentPath: string;
  } | null>(null);
  const [foldersMounted, setFoldersMounted] = useState(memoListView === 'folders');

  useEffect(() => {
    if (memoListView === 'folders') setFoldersMounted(true);
  }, [memoListView]);

  useEffect(() => {
    if (!showFolderView) return;
    setNotebookDropdownOpen(false);
    setSortSubmenuOpen(false);
  }, [showFolderView]);

  useEffect(() => {
    setCreateFolderRequest(null);
    handleCreatedCardRevealed();
  }, [handleCreatedCardRevealed, selectedNotebook?.id]);

  // 选中标签的展示名: tagMap 只收录真实 tag (id = 完整路径, 如
  // "Flowix/云存储"), 不含路径前缀 segment。选中父节点 (e.g. "Flowix")
  // 时 selectedTagId = fullPath "Flowix" 是前缀而非任何 memo 的真实 tag,
  // tagMap 取不到, fallback 到 activeTagId (即 fullPath) 本身展示 ──
  // 与 memo-card 的 `tagMap[tagId] || tagId` 同模式。
  const activeTagName = activeTagId ? (tagMap[activeTagId] ?? activeTagId) : null;

  // 顶部标题：有筛选时只拼筛选值（位置文件夹名 / #标签 / 待办 / 颜色 / 时间范围），
  // 不带笔记本名；无筛选时展示「笔记」。thisWeek/thisMonth 也算筛选，避免选了
  // 时间范围却仍显示「笔记」。tagged 但无具体 tag（activeTagName 为空）时视为无筛选。
  const { headerLabel, hasActiveFilter } = (() => {
    const parts: string[] = [];
    if (locationPath) {
      parts.push(fileNameFromPath(locationPath));
    }
    if (activePluginId) {
      return {
        headerLabel: activePluginId === 'mindmap'
          ? '思维导图'
          : activePluginId === 'webpage' ? '网页' : activePluginId,
        hasActiveFilter: true,
      };
    }
    if (activeFilter === 'custom' && activeCustomFilter) {
      return { headerLabel: activeCustomFilter.name, hasActiveFilter: true };
    }
    // tag 保留 "#" 前缀; 其余筛选 (待办/对话/颜色/只看本周/只看本月) 仅展示文案,
    // 不带 "@" 前缀。
    if (activeTagName) parts.push(`#${activeTagName}`);
    if (activeFilter === 'todos') parts.push(t('memo.list.filterTasks'));
    if (activeFilter === 'agents') parts.push(t('memo.navigation.conversations'));
    if (activeFilter === 'color') {
      const colorLabel =
        colorFilter === 'any'
          ? t('memo.list.filterColorAny')
          : colorFilter === 'none'
            ? t('document.color.noColorTooltip')
            : t(COLOR_LABEL_KEYS[colorFilter]);
      parts.push(colorLabel);
    }
    if (activeFilter === 'thisWeek') parts.push(t('memo.list.filterThisWeek'));
    if (activeFilter === 'thisMonth') parts.push(t('memo.list.filterThisMonth'));
    return parts.length > 0
      ? { headerLabel: parts.join(' '), hasActiveFilter: true }
      // 下拉按钮本身保留；笔记 tab（偏好 'detailed'）无筛选时标题展示「笔记」，
      // 文件夹视图（无选中笔记本的兜底场景）仍展示「全部」。
      : {
        headerLabel: memoListView === 'detailed'
          ? t('memo.list.viewCardsShort')
          : t('memo.list.headerAll'),
        hasActiveFilter: false,
      };
  })();

  const handleFilterChange = useCallback((filter: typeof activeFilter) => {
    if (filter !== 'tagged') {
      setSelectedTagId(null);
    }
    // 切到非 color filter 时, 保留 colorFilter 值, 切回时恢复 — 用户预期
    // 切到其他筛选再回来, 之前选的颜色还在。
    setActiveFilter(filter);
  }, [setActiveFilter, setSelectedTagId]);

  const handleClearFilter = useCallback(() => {
    setSelectedTagId(null);
    setColorFilter('any');
    setActiveFilter('all');
    const state = useNoteStore.getState();
    if (state.selectedNotebook) {
      state.setDataCondition(state.selectedNotebook.id, {});
      state.setMemoListLocation(state.selectedNotebook.id, null);
    }
    setNotebookDropdownOpen(false);
  }, [setActiveFilter, setColorFilter, setSelectedTagId]);

  // 排序二级弹窗顶部的时间范围选中回调: 同步 activeFilter + 关闭菜单。
  const handlePeriodFilterSelect = useCallback(
    (filter: typeof activeFilter) => {
      handleFilterChange(filter);
      setSortSubmenuOpen(false);
      setNotebookDropdownOpen(false);
    },
    [handleFilterChange, setNotebookDropdownOpen],
  );

  // 排序二级弹窗的选中回调: 同步 activeSort + 关父 dropdown。
  const handleSortFromSubmenu = useCallback(
    (sort: typeof activeSort) => {
      setActiveSort(sort);
      setSortSubmenuOpen(false);
      setNotebookDropdownOpen(false);
    },
    [setActiveSort, setNotebookDropdownOpen],
  );

  // 当 dropdown 关闭时, 同步把 sort submenu 收掉。
  useEffect(() => {
    if (!notebookDropdownOpen) {
      setSortSubmenuOpen(false);
    }
  }, [notebookDropdownOpen]);

  const openDocumentCreateDialog = useCallback((kind: NotebookDocumentCreateRequest['kind'], viewType?: TableViewType) => {
    if (!selectedNotebook || selectedNotebook.missing) return;
    const notebook = selectedNotebook;
    handleCreateTypeMenuOpenChange(false);
    setDocumentCreateRequest({
      kind, notebook, viewType,
      parentFolder: async () => {
        if (mainTargetParentPath !== null) {
          const relative = notebookRelativeDirectoryPath(notebook.path, mainTargetParentPath);
          if (relative !== null) return relative;
        }
        return defaultCreateFolderReady
          ? defaultCreateFolder
          : (await fileApi.getNotebookViewPreferences(notebook.path)).defaultCreateFolder;
      },
    });
  }, [defaultCreateFolder, defaultCreateFolderReady, handleCreateTypeMenuOpenChange, selectedNotebook, mainTargetParentPath]);
  useEffect(() => {
    const handleOpenNotebookDocumentCreateDialog = (event: Event) => {
      const request = (event as CustomEvent<OpenNotebookDocumentCreateDialogRequest>).detail;
      if (!request) return;
      const notebook = useNoteStore.getState().notebooks.find((entry) => entry.id === request.notebookId);
      if (!notebook || notebook.missing) return;
      event.preventDefault();
      openDocumentCreateDialog(request.kind, request.viewType);
    };
    window.addEventListener('flowix:open-create-notebook-document-dialog', handleOpenNotebookDocumentCreateDialog);
    return () => window.removeEventListener('flowix:open-create-notebook-document-dialog', handleOpenNotebookDocumentCreateDialog);
  }, [openDocumentCreateDialog]);

  const handleCreateAgentConversation = useCallback((typeKey: AgentTypeKey) => {
    if (!selectedNotebookId) return;
    createAndOpenAgentConversation(typeKey, selectedNotebookId);
  }, [selectedNotebookId]);

  const handleCreateFromTemplate = useCallback(async (templateId: string) => {
    if (!selectedNotebook) return;
    try {
      const created = await noteApi.createFromTemplate(templateId, selectedNotebook.id);
      useNoteStore.getState().upsertCreatedNote(created);
      handleCreateTypeMenuOpenChange(false);
      await openNotebookNote(created.path, selectedNotebook);
    } catch (error) {
      logger.error('create note from template failed', { error, templateId, notebookId: selectedNotebook.id });
      toast.error(describeError(error, t, 'memo.create.templateFailed'));
    }
  }, [handleCreateTypeMenuOpenChange, selectedNotebook, t]);

  const handleCreateFolder = useCallback(() => {
    if (!selectedNotebook) return;
    const notebookRoot = selectedNotebook.path.replace(/\/+$/, '');
    setCreateFolderRequest({
      id: Date.now(),
      parentPath: notebookRoot,
    });
  }, [selectedNotebook]);

  return (
    <div className="memo-list relative flex h-full min-w-0 select-none flex-col bg-[var(--list-bg)]">
      <MemoListDataLoader
        dataLoadingEnabled={dataLoadingEnabled && memoListView !== 'folders'}
        startupPhase={startupPhase}
        initialMemoQueryKey={initialMemoQueryKey}
        memoListQueryKey={memoListQueryKey}
        selectedNotebookId={selectedNotebookId}
        activeFilter={activeFilter}
        activeSort={activeSort}
        activeTagId={activeTagId}
        colorFilter={colorFilter}
        activePluginId={activePluginId}
        activeCustomFilterId={activeCustomFilterId}
        dataCondition={dataCondition}
        memoListRefreshTrigger={memoListRefreshTrigger}
        loadNotes={loadNotes}
        setLoadedMemoListQueryKey={setLoadedMemoListQueryKey}
        setIsMemoListLoading={setIsMemoListLoading}
        onLoadError={handleMemoListLoadError}
        onLoadStart={handleMemoListLoadStart}
        onLoadSuccess={handleMemoListLoadSuccess}
      />
      <MemoListHeader
        state={{
          folderMode: memoListView === 'folders',
          folderViewVisible: showFolderView,
          title: headerLabel,
          hasActiveFilter,
          // 只表示属性 / 文件名条件；位置等其他筛选由 hasActiveFilter 覆盖。
          hasDataCondition: Boolean(dataConditionBase),
          activeFilter,
          activeSort,
          notebookPath: selectedNotebook?.path,
          hasNotebook: Boolean(selectedNotebook),
          notebookMissing: Boolean(selectedNotebook?.missing),
          defaultCreateFolder,
          notebookDropdownOpen,
          sortSubmenuOpen,
          createTypeMenuOpen,
          isCreatingMemo,
          hideCreateButton: showFolderView && repositoriesPageOpen,
          createTemplates,
          conversationOptions: newConversationSelection.options,
          createViewsExpanded,
        }}
        actions={{
          onNotebookDropdownOpenChange: setNotebookDropdownOpen,
          onSortSubmenuOpenChange: setSortSubmenuOpen,
          onCreateTypeMenuOpenChange: handleCreateTypeMenuOpenChange,
          onClearFilter: handleClearFilter,
          onSaveDefaultCreateFolder: handleSaveDefaultCreateFolder,
          onSelectPeriod: handlePeriodFilterSelect,
          onSelectSort: handleSortFromSubmenu,
          onToggleCreateViewsExpanded: () => setCreateViewsExpanded((expanded) => !expanded),
          onCreateMemo: () => { void handleCreateMemo(); },
          onCreateFromTemplate: handleCreateFromTemplate,
          onCreateAgentConversation: handleCreateAgentConversation,
          onOpenDocumentCreate: openDocumentCreateDialog,
        }}
      />

      {documentCreateRequest && <NotebookDocumentCreateDialog request={documentCreateRequest} onClose={() => setDocumentCreateRequest(null)} />}

      <ListSurfaceViewport className="flex">
    {startupPhase === 'error' && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--card)]/95">
            <div className="flex max-w-[260px] flex-col items-center gap-3 px-4 text-center">
              <span className="text-sm text-[var(--muted-foreground)]">
                {t('memo.list.loadFailed')}
              </span>
              {startupError && (
                <span className="max-w-full truncate text-xs text-[var(--muted-foreground)]" title={startupError}>
                  {startupError}
                </span>
              )}
              <Button size="sm" className="rounded-lg" onClick={handleRetryStartup}>
                {t('error.retry')}
              </Button>
            </div>
      </div>
    )}
        {(startupPhase === 'idle' || startupPhase === 'loading') && (
          <NotebookLoadingState
            ariaLabel={t('memo.list.loadingNotebook')}
            className="absolute inset-0 z-20 bg-[var(--card)]/80"
          />
        )}
        {foldersMounted && selectedNotebook && (
          <div
            className={cn('absolute inset-0', showFolderView && defaultCreateFolderReady ? '' : 'hidden')}
            aria-hidden={!showFolderView || !defaultCreateFolderReady}
          >
            <NotebookFolderView
              key={selectedNotebook.id}
              notebook={selectedNotebook}
              skipInitialLoading={skipInitialNotebookLoading}
              createFolderRequest={createFolderRequest}
              onCreateFolder={handleCreateFolder}
              defaultCreateFolder={defaultCreateFolder}
              onSetDefaultCreateFolder={handleFolderDefaultCreateFolderChange}
              onRepositoriesPageOpenChange={setRepositoriesPageOpen}
              isActive={isActive && dataLoadingEnabled && showFolderView && defaultCreateFolderReady}
              onCreateNote={handleCreateNoteInFolder}
            />
          </div>
        )}
        {foldersMounted && selectedNotebook && showFolderView && !defaultCreateFolderReady && !skipInitialNotebookLoading && (
          <NotebookLoadingState
            ariaLabel={t('memo.list.loadingNotebook')}
            className="absolute inset-0 z-10 bg-[var(--card)]/80"
          />
        )}
        <div
          className={cn('absolute inset-0', showFolderView ? 'hidden' : '')}
          aria-hidden={showFolderView}
        >
          <MemoListCardsContent
            active={isActive && !showFolderView}
            paginationActive={isActive && dataLoadingEnabled && memoListView !== 'folders'}
            showScrollTopHint={memoListView !== 'folders'}
            notebook={selectedNotebook}
            tagMap={tagMap}
            state={{
              queryKey: currentMemoListQueryKey,
              error: currentMemoListError,
              hasData: hasCurrentMemoListData,
              indexFailed,
              loading: showMemoListLoading,
              skipInitialLoading: skipMemoListLoading,
              loadingMore: memoListLoadingMore,
              hasMore: memoListHasMore,
            }}
            actions={{
              onRetry: retryIndexOrList,
              onRetryMore: handleRetryMemoListMore,
              onLoadMore: handleLoadMoreMemos,
            }}
            revealKey={createdCardRevealKey}
            onRevealed={handleCreatedCardRevealed}
            registerCard={registerCard}
            onListRendered={onListRendered}
          />
        </div>
      </ListSurfaceViewport>
    </div>
  );
}
