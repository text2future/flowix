'use client';

import { resolveSessionDocumentContext } from '@features/workspace/public/session-runtime-api';

import { MainListColumnSection } from './components/main-list-column-section';
import { WorkspaceColumns } from './components/workspace-columns';
import { MainLayoutStartupFailureOverlay } from './components/main-layout-startup-failure-overlay';

import { setMemoListViewPreference, useMemoListViewPreference } from '@features/preferences/public/runtime-api';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  navigateDocumentHistory,
  useDocumentCommands,
  useShellDocumentHistory,
  useShellDocumentViewModel,
  captureLatestDocumentContent,
  setDocumentEditorMode,
  useDocumentEditorMode,
  type DocumentEditorMode,
  type DocumentHistoryEntry,
} from '@features/document/public/shell-api';
import {
  MemoListServicesHost,
  useShellMemoViewModel,
  useAccessSpaceSelectionCount,
  useAccessSpaceSelectedPaths,
  useAccessSpaceSelectionContentKinds,
  type Notebook,
} from '@features/memo/public/shell-api';
import { useSettingsStore } from '@/lib/store/settings-store';
import { useWorkspaceStartupStore, isWorkspaceInteractive } from '@/lib/store/workspace-startup-store';
import { useShallow } from 'zustand/react/shallow';
import { WindowsTitlebarControls } from '@shared/window-titlebar-controls';
import { SurfaceBoundary } from '@shared/surface-boundary';
import { NotebookDeleteDialog } from '@features/shell/components/notebook-delete-dialog';
import { ExternalFileDropOverlay } from '@features/shell/components/drag-overlay/external-file-drop-overlay';
import { useMainMiddleColumnController } from '@features/shell/hooks/use-main-middle-column-controller';
import { useMainPanelController } from '@features/shell/hooks/use-main-panel-controller';
import { useExternalFileDeletion } from '@features/shell/hooks/use-external-file-deletion';
import { useFileMenuCommands } from '@features/shell/hooks/use-file-menu-commands';
import { useAppUpdateCommand } from '@features/shell/hooks/use-app-update-command';
import { useMediaActions } from '@features/shell/hooks/use-media-actions';
import { useMainColumnPresentation } from '@features/shell/hooks/use-main-column-presentation';
import { useDocumentTitlebarProps } from '@features/shell/hooks/use-document-titlebar-props';
import { useProductIntro } from '@features/shell/hooks/use-product-intro';
import { useI18n } from '@/lib/i18n';
import type { AppUpdaterState } from '@features/shell/hooks/use-app-updater';
import type { DocumentSurfaceContext } from '@features/surface/public/shell-api';
import type { PluginDescriptor } from '@platform/tauri/client';
import { useShellWorkspaceViewModel, BROWSER_COLUMN_MIN_WIDTH } from '@features/workspace/public/shell-api';
import type { SessionSurfaceTarget } from '@features/workspace/public/session-api';
import type { Editor } from '@tiptap/core';
import { MainStatusBarHost } from '@features/shell/components/main-status-bar-host';
import { OnboardingScreen } from '@features/onboarding';
import { finishOnboardingNotebook } from '@features/shell/use-cases/finish-onboarding';
import { documentHistoryEntryKey } from '@features/document/public/shell-api';
import { historyEntryFromSessionTarget } from '@features/workspace/public/shell-api';

const DOCUMENT_PANEL_MIN_WIDTH = BROWSER_COLUMN_MIN_WIDTH;

function isDifferentHistoryTarget(
  entry: DocumentHistoryEntry,
  currentSessionTarget: SessionSurfaceTarget,
): boolean {
  return documentHistoryEntryKey(entry)
    !== documentHistoryEntryKey(historyEntryFromSessionTarget(currentSessionTarget));
}

export interface MainLayoutBusinessController {
  notebookToDelete: Notebook | null;
  notebookCreateRequest: number;
  cancelDeleteNotebook(): void;
  confirmDeleteNotebook(deleteLocalFiles: boolean): Promise<void>;
  createNotebook(): void;
  deleteNotebook(notebook: Notebook): void;
  editNotebook(notebook: Notebook): void;
  openPlugin(plugin: PluginDescriptor): Promise<void>;
  switchFolderCollectionType(target: {
    filePath: string;
    notebookPath: string;
    notebookId: string;
  }, type: 'table' | 'media_library'): Promise<void>;
  selectNotebook(notebook: Notebook): void;
}

export interface MainLayoutSystemController {
  onboardingOpen: boolean;
  onboardingLoading: boolean;
  updater: AppUpdaterState;
  hasPendingAppUpdateResult: boolean;
  presentPendingAppUpdateResult(): void;
  completeOnboarding(): Promise<void>;
}

export function MainLayout({
  business,
  system,
}: {
  business: MainLayoutBusinessController;
  system: MainLayoutSystemController;
}) {
  const { t, language } = useI18n();
  const [recentExportPath, setRecentExportPath] = useState<string | null>(null);
  const {
    notebookToDelete,
    notebookCreateRequest,
    cancelDeleteNotebook,
    confirmDeleteNotebook,
    createNotebook: handleCreateNotebook,
    deleteNotebook: handleDeleteNotebook,
    editNotebook: handleEditNotebook,
    selectNotebook: handleSelectNotebook,
  } = business;
  const {
    onboardingOpen,
    onboardingLoading,
    updater,
    hasPendingAppUpdateResult,
    presentPendingAppUpdateResult,
    completeOnboarding,
  } = system;
  const { productIntroOpen, setProductIntroOpen, showProductIntroAfterOnboarding } =
    useProductIntro({
      hasPendingAppUpdateResult,
      onboardingLoading,
      onboardingOpen,
      presentPendingAppUpdateResult,
    });
  // 切片订阅：每个 useStore 只取真正用到的字段，setter 走 useShallow 聚合。
  // 替代原来的 `useNoteStore()` / `useDocumentStore()` / `useSettingsStore()`
  // 全量订阅 —— 任何 set 都会让 MainLayout 整树重渲，跨菜单栏 / 状态栏 /
  // document 容器一起抖。切到 selector 后, 只在用到的字段变化时本组件
  // 才重渲, memo-list / document-container 各自独立订阅, 互不污染。
  const {
    notebooks,
    selectedNotebook,
    startupPhase: memoStartupPhase,
    middleColumnView,
    activeFilter,
    activeSort,
    setActiveFilter,
    setMiddleColumnView,
    loadNotes,
    triggerRefresh,
  } = useShellMemoViewModel();
  const memoListView = useMemoListViewPreference();
  const isAgentConversationView = middleColumnView === 'conversations';
  const {
    activeExternalSession: loadedExternalSession,
  } = useShellDocumentViewModel();

  const {
    memoListVisible,
    setMemoListVisible,
  } = useSettingsStore(
    useShallow((s) => ({
      memoListVisible: s.memoListVisible,
      setMemoListVisible: s.setMemoListVisible,
    })),
  );
  const {
    navigation: navigationState,
    browserColumnVisible,
    browserColumnSplitRatio,
    setBrowserColumnSplitRatio,
    focusedColumnId,
    notebookSwitching,
  } = useShellWorkspaceViewModel();
  const activeExternalSession = useMemo(() => resolveSessionDocumentContext(navigationState.target, loadedExternalSession, notebooks),
    [navigationState.target, loadedExternalSession, notebooks]);
  const currentDocumentPath = activeExternalSession?.fileIdentity.path ?? null;
  const documentTransitionId = navigationState.target.kind === 'external' ? navigationState.target.transitionId : null;

  const interactive = useWorkspaceStartupStore(isWorkspaceInteractive);
  const nativeStartup = useWorkspaceStartupStore(useShallow((state) => ({
    phase: state.nativePhase,
    stage: state.nativeStage,
    step: state.nativeStep,
    error: state.nativeError,
  })));
  // Only the failure banner reads this store. Subscribing to the whole store
  // re-rendered the entire layout (memo list, titlebar, status bar) on every
  // startup progress tick.
  const workspaceStartup = useWorkspaceStartupStore(useShallow((state) => ({
    status: state.status,
    error: state.error,
  })));
  // Native error UI remains in the layout; the root overlay owns all loading visuals.
  const startupStatus = nativeStartup;
  const documentHistory = useShellDocumentHistory();
  const canNavigateBack = documentHistory.backStack.some((entry) => (
    isDifferentHistoryTarget(
      entry,
      navigationState.target,
    )
  ));
  const canNavigateForward = documentHistory.forwardStack.some((entry) => (
    isDifferentHistoryTarget(
      entry,
      navigationState.target,
    )
  ));
  const [isSearchPanelOpen, setIsSearchPanelOpen] = useState(false);
  const accessSpaceSelectionCount = useAccessSpaceSelectionCount();
  const accessSpaceSelectedPaths = useAccessSpaceSelectedPaths();
  const accessSpaceSelectionContentKinds = useAccessSpaceSelectionContentKinds();
  const hasMultipleDocumentsSelected = accessSpaceSelectionCount > 1;
  const sessionTarget = navigationState.target;
  const mediaTarget = sessionTarget.kind === 'media' ? sessionTarget : null;
  const activePlugin = sessionTarget.kind === 'plugin-workbench'
    ? sessionTarget.plugin
    : null;
  const currentDocumentContentRef = useRef('');
  const currentDocumentEditorRef = useRef<Editor | null>(null);
  const {
    browserColumnLayout,
    browserColumnLayoutKey,
    collapseMemoList,
    handleBrowserColumnResize,
    resizeMemoList,
    setIsDraggingListDivider,
    handleToggleMemoList,
    isDraggingListDivider,
    isMemoListAnimating,
    isMemoListHidden,
    memoColWidth,
  } = useMainPanelController({
    browserColumnVisible,
    browserColumnSplitRatio,
    documentPanelMinWidth: DOCUMENT_PANEL_MIN_WIDTH,
    memoListVisible,
    setBrowserColumnSplitRatio,
    setMemoListVisible,
  });
  const {
    shouldRenderAgentConversationList,
    showMemoListSurface,
    memoListPreviewVisible,
    memoListPreviewPhase,
    handleMemoListPreviewTriggerEnter,
    handleMemoListPreviewTriggerLeave,
    handleMemoListPreviewEnter,
    handleMemoListPreviewLeave,
    agentConversationListNode,
  } = useMainMiddleColumnController({
    onConversationListBack: () => {
      void setMemoListViewPreference('folders');
      setMiddleColumnView('notes');
    },
    isAgentConversationView,
    isMemoListHidden,
  });
  const currentFileIdentity = activeExternalSession?.fileIdentity ?? null;
  const currentDocumentInstanceKey = currentFileIdentity?.displayId ?? null;
  const mainMemoEditorIdentity = useMemo(() => activeExternalSession
    ? {
        kind: 'md' as const,
        path: activeExternalSession.fileIdentity.path,
        displayId: activeExternalSession.fileIdentity.displayId,
      }
    : null, [activeExternalSession]);
  const mainEditorMode = useDocumentEditorMode(
    'column-1',
    mainMemoEditorIdentity ?? {
      kind: 'md',
      path: currentDocumentPath ?? '',
      displayId: activeExternalSession?.fileIdentity.displayId ?? 'inactive-external-display',
    },
  );
  const getCurrentDocumentContent = useCallback(() => currentDocumentContentRef.current, []);
  const getCurrentDocumentEditor = useCallback(() => currentDocumentEditorRef.current, []);
  const handleDocumentEditorReady = useCallback((editor: Editor | null) => {
    currentDocumentEditorRef.current = editor;
  }, []);
  const handleDocumentExported = useCallback((filePath: string) => {
    setRecentExportPath(filePath);
  }, []);
  const {
    handleCopyFullText,
    handleExportMarkdown,
    handleSaveAsTemplate,
    handleExportWord,
    handleExportPdf,
    handlePrint,
  } = useDocumentCommands({
    currentDocumentPath,
    getCurrentDocumentContent,
    getCurrentDocumentEditor,
    onExported: handleDocumentExported,
  });

  // 文件菜单的打开 / 共享 / 导出 / 打印都落在主栏这份文档上 (导入由文件树接管)。
  useFileMenuCommands({
    currentDocumentPath,
    onExportMarkdown: handleExportMarkdown,
    onExportWord: handleExportWord,
    onExportPdf: handleExportPdf,
    onPrint: handlePrint,
  });

  // 应用菜单「检查更新」: 菜单发意图, 这里接到更新 store (失败/已最新给 toast)。
  useAppUpdateCommand();

  const { handleDeleteExternalFile } = useExternalFileDeletion();

  // The DocumentContainer owns the import hook because it needs the editor's contentRef and saveDoc.
  // The titlebar renders the path, so it receives the container API through this bridge.
  // Keep the setter memoized so the container effect does not rerun on each parent render.
  useEffect(() => {
    currentDocumentContentRef.current = '';
    currentDocumentEditorRef.current = null;
    setRecentExportPath(null);
  }, [currentDocumentInstanceKey]);

  // Reset search when switching memos because results belong to the current editor state.
  // Results from the previous memo are no longer relevant after the switch.
  useEffect(() => {
    setIsSearchPanelOpen(false);
  }, [currentDocumentInstanceKey]);

  const handleOpenTodos = useCallback(async () => {
    const nextFilter = activeFilter === 'todos' ? 'all' : 'todos';
    setMemoListVisible(true);
    void setMemoListViewPreference('detailed');
    setMiddleColumnView('notes');
    setActiveFilter(nextFilter);
    await loadNotes({
      notebookId: selectedNotebook?.id,
      filter: nextFilter,
      sort: activeSort,
    });
  }, [
    activeFilter,
    activeSort,
    loadNotes,
    selectedNotebook?.id,
    setActiveFilter,
    setMemoListVisible,
    setMiddleColumnView,
  ]);

  const handleNavigateBack = useCallback(() => {
    void navigateDocumentHistory('back');
  }, []);

  const handleNavigateForward = useCallback(() => {
    void navigateDocumentHistory('forward');
  }, []);

  const {
    handleCopyMediaLink,
    handleRevealMedia,
    handleRequestDeleteMedia,
  } = useMediaActions(mediaTarget);

  const handleSetMainEditorMode = useCallback((mode: DocumentEditorMode) => {
    if (!mainMemoEditorIdentity || mainEditorMode === mode) return;
    captureLatestDocumentContent(mainMemoEditorIdentity, 'column-1');
    setDocumentEditorMode('column-1', mainMemoEditorIdentity, mode);
  }, [mainEditorMode, mainMemoEditorIdentity]);
  const handleViewSourceMode = useCallback(() => handleSetMainEditorMode('source'), [handleSetMainEditorMode]);

  useEffect(() => {
    const handleViewSource = () => handleViewSourceMode();
    window.addEventListener('flowix:view-source-mode', handleViewSource);
    return () => window.removeEventListener('flowix:view-source-mode', handleViewSource);
  }, [handleViewSourceMode]);

  const mainColumnDocument: DocumentSurfaceContext | null = currentDocumentPath && currentFileIdentity
    ? activeExternalSession ? {
          identity: {
            kind: 'external' as const,
            fileIdentity: activeExternalSession.fileIdentity,
            scopePath: activeExternalSession.scopePath,
            indexable: activeExternalSession.indexable,
            transitionId: documentTransitionId,
          },
          instanceKey: activeExternalSession.fileIdentity.displayId,
          documentProps: {
            notebookId: activeExternalSession.notebookId ?? null,
            notebookPath: activeExternalSession.notebookPath ?? null,
            transitionId: documentTransitionId,
            initialFocus: activeExternalSession.initialFocus,
            initialPage: activeExternalSession.initialPage,
            isExternalDocument: true,
            documentSessionMode: 'isolated',
            workspaceHost: 'column-1',
            externalScopePath: activeExternalSession.scopePath,
            searchPanelOpen: isSearchPanelOpen,
            onSearchPanelOpenChange: setIsSearchPanelOpen,
            onMetainfoData: (data: { memoContent: string }) => {
              currentDocumentContentRef.current = data.memoContent;
            },
            onEditorReady: handleDocumentEditorReady,
          },
        } : null
    : null;
  const {
    mainColumnPresentation,
    mainRuntimePresentation,
    mainSurfaceBlockingLoading,
    mainCapabilities,
    mainHeaderStyle,
    isAgentConversationDetail,
  } = useMainColumnPresentation({
    navigation: navigationState,
    selectedNotebook,
    mainColumnDocument,
    activePlugin,
    currentDocumentPath,
    currentDocumentContentRef,
  });
  const documentTitlebarProps = useDocumentTitlebarProps({
    mainColumnPresentation,
    mainRuntimePresentation,
    mainCapabilities,
    mainHeaderStyle,
    browserColumnVisible,
    mainEditorMode,
    handleSetMainEditorMode,
    isMemoListHidden,
    handleToggleMemoList,
    canNavigateBack,
    canNavigateForward,
    handleNavigateBack,
    handleNavigateForward,
    handleCopyFullText,
    handleExportMarkdown,
    handleSaveAsTemplate,
    handleExportWord,
    handleExportPdf,
    handleDeleteExternalFile,
    mediaActions: mediaTarget ? {
      onCopyLink: handleCopyMediaLink,
      onRevealInFileManager: handleRevealMedia,
      onRequestDelete: handleRequestDeleteMedia,
    } : undefined,
    activeExternalSession,
    selectedNotebook,
    fileBrowserContext: sessionTarget.kind === 'external'
      ? sessionTarget.fileBrowser ?? null
      : sessionTarget.kind === 'file-browser' ? sessionTarget : null,
    notebooks,
  });

  return (
    <div
      // 用 100%（#root 已撑满 html/body）而不是 100vw/100vh：应用把
      // ::-webkit-scrollbar 改成了占布局的原生滚动条，一旦文档级滚动条出现过一次，
      // 100vw/100vh 就永久比可用区域多出滚动条宽度，横竖两根滚动条会互相"续命"，
      // 看起来就是整个窗体冒出了左右上下滚动条。100% 跟随内容盒，不会自锁。
      className="flowix-main-layout relative flex h-full w-full overflow-hidden"
      data-tauri-drag-region={!interactive || undefined}
      data-agent-conversation-view={isAgentConversationView || undefined}
      data-agent-conversation-detail={isAgentConversationDetail || undefined}
      style={{ backgroundColor: 'var(--frame-bg)' }}
    >
      <WindowsTitlebarControls />
      {/* Keep window controls and startup retry UI outside the business barrier. */}
      <div className="contents" inert={!interactive} aria-busy={!interactive}>
      {interactive && <ExternalFileDropOverlay />}
      <div className="flex flex-1 overflow-hidden">
        <div className="flex flex-col flex-1 overflow-hidden">
          {/* 状态栏上方的内容容器：方角贴住底栏，只用 1px 下边框（与 divide 同色）分隔。 */}
          <div className="relative flex flex-1 h-full overflow-hidden border-b border-[var(--divider)]">
          <MainListColumnSection
            selectedNotebook={selectedNotebook}
            isMemoListHidden={isMemoListHidden}
            memoListPreviewVisible={memoListPreviewVisible}
            memoListPreviewPhase={memoListPreviewPhase}
            memoColWidth={memoColWidth}
            isDraggingListDivider={isDraggingListDivider}
            collapseMemoList={collapseMemoList}
            expandSidebar={handleToggleMemoList}
            resizeMemoList={resizeMemoList}
            setIsDraggingListDivider={setIsDraggingListDivider}
            handleMemoListPreviewEnter={handleMemoListPreviewEnter}
            handleMemoListPreviewLeave={handleMemoListPreviewLeave}
            language={language}
            middleColumnView={middleColumnView}
            memoListView={memoListView}
            setMiddleColumnView={setMiddleColumnView}
            isAgentConversationView={isAgentConversationView}
            shouldRenderAgentConversationList={shouldRenderAgentConversationList}
            agentConversationListNode={agentConversationListNode}
          />
          <WorkspaceColumns
            navigationState={navigationState}
            browserColumnVisible={browserColumnVisible}
            browserColumnLayout={browserColumnLayout}
            browserColumnLayoutKey={browserColumnLayoutKey}
            handleBrowserColumnResize={handleBrowserColumnResize}
            focusedColumnId={focusedColumnId}
            isMemoListHidden={isMemoListHidden}
            isMemoListAnimating={isMemoListAnimating}
            handleMemoListPreviewTriggerEnter={handleMemoListPreviewTriggerEnter}
            handleMemoListPreviewTriggerLeave={handleMemoListPreviewTriggerLeave}
            handleMemoListPreviewEnter={handleMemoListPreviewEnter}
            hasMultipleDocumentsSelected={hasMultipleDocumentsSelected}
            accessSpaceSelectionCount={accessSpaceSelectionCount}
            accessSpaceSelectedPaths={accessSpaceSelectedPaths}
            accessSpaceSelectionContentKinds={accessSpaceSelectionContentKinds}
            mainColumnPresentation={mainColumnPresentation}
            documentTitlebarProps={documentTitlebarProps}
            canNavigateBack={canNavigateBack}
            canNavigateForward={canNavigateForward}
            handleNavigateBack={handleNavigateBack}
            handleNavigateForward={handleNavigateForward}
            handleToggleMemoList={handleToggleMemoList}
            recentExportPath={recentExportPath}
            onDismissExportNotice={() => setRecentExportPath(null)}
            mainSurfaceBlockingLoading={mainSurfaceBlockingLoading}
            notebookSwitching={notebookSwitching}
            language={language}
          />
          </div>
          {/* Status bar */}
          <SurfaceBoundary name="status-bar" language={language}>
            <MainStatusBarHost
              onSelectNotebook={handleSelectNotebook}
              onEditNotebook={handleEditNotebook}
              onDeleteNotebook={handleDeleteNotebook}
              onCreateNotebook={handleCreateNotebook}
              onOpenTodos={handleOpenTodos}
              productIntroOpen={productIntroOpen}
              onProductIntroOpenChange={setProductIntroOpen}
              updater={updater}
            />
          </SurfaceBoundary>
        </div>
      </div>

      <NotebookDeleteDialog
        key={notebookToDelete?.id ?? 'closed'}
        target={notebookToDelete ? { id: notebookToDelete.id, name: notebookToDelete.name } : null}
        onCancel={cancelDeleteNotebook}
        onConfirm={confirmDeleteNotebook}
      />

      <MemoListServicesHost
        notebookCreateRequest={notebookCreateRequest}
        onRefresh={triggerRefresh}
        suppressEmptyNotebookPrompt={onboardingLoading || onboardingOpen}
      />

      </div>

      {(startupStatus.phase === 'failed'
        || workspaceStartup.status === 'failed'
        || (memoStartupPhase === 'error' && (!showMemoListSurface || isMemoListHidden))) && (
        <MainLayoutStartupFailureOverlay
          startupStatus={startupStatus}
          workspaceStartup={workspaceStartup}
        />
      )}

      {onboardingOpen && (
        <OnboardingScreen
          onClose={() => { void completeOnboarding(); }}
          onFinish={async (notebook, { startImport }) => {
            await finishOnboardingNotebook(notebook, { startImport }, {
              completeOnboarding,
              failureTitle: t('memo.list.createFailed'),
              retryLabel: t('error.retry'),
            });
            showProductIntroAfterOnboarding();
          }}
        />
      )}
    </div>
  );
}
