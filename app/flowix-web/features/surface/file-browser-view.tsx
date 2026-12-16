import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ChevronRight, MoreHorizontal, Package, Trash2 } from 'lucide-react';
import { CaretDownIcon, FolderSimpleIcon, PlusIcon } from '@phosphor-icons/react';
import { FolderFileTree } from '@features/memo/components/folder-file-tree';
import { useFolderTree } from '@features/memo/components/use-folder-tree';
import { useNoteStore } from '@features/memo/store';
import type { FileBrowserContext } from '@features/workspace/store/file-browser-target';
import { useAgentWorkspaceStore } from '@features/agent/store/agent-workspace-store';
import { toast } from '@/lib/toast';
import { useI18n } from '@/lib/i18n';
import { Tooltip } from '@shared/ui/tooltip';
import { openPath } from '@platform/tauri/opener';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@shared/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover';
import { breadcrumbSignature, useBreadcrumbCollapse } from '@shared/hooks/use-breadcrumb-collapse';
import { markRepositoryBreadcrumbItems, resolveFileBrowserBreadcrumbItems, type FileBrowserBreadcrumbItem } from './file-browser-breadcrumb';
import { files, type FileBrowserDirectoriesChangedEvent } from '@platform/tauri/client';
import { subscribe } from '@platform/tauri/event-bus';
import { canonicalPath, notebookForPath } from '@/lib/path';
import { collectionFileKind } from '@/lib/collection-file-kind';
import { CollectionResourceIcon } from '@features/collection/public/appearance-api';
import { isMarkdownFilePath } from '@features/content/public/content-api';
import { useNotebooks } from '@features/memo/public/notebook-api';
import { NotebookNoteResourceIcon } from '@features/memo/public/tree-metadata-api';
import { TREE_ICON_COLOR_CLASS } from '@shared/ui/tree-icon-color';
import { createLogger } from '@/lib/logger';
import { resolveFileBrowserRoot, type FileBrowserTarget } from '@features/workspace/store/file-browser-target';
import { ResourceFileIcon, ResourceFolderIcon } from '@features/content/public/resource-icon-api';

const FILE_BROWSER_DIRECTORIES_CHANGED_EVENT = 'file-browser-directories-changed';
const fileBrowserLogger = createLogger('file-browser-watch');
function canonicalDirectoryPath(path: string): string {
  return canonicalPath(path).replace(/\/+$/, '') || '/';
}

export interface FileBrowserViewSurface extends FileBrowserTarget {
  /** Hide the adjacent tree controls/panel while retaining the breadcrumb bar. */
  fileTreeEnabled?: boolean;
  /** Hide the source selector in Browser Column, while keeping path breadcrumbs. */
  sourceMenuEnabled?: boolean;
  content?: ReactNode;
  onSelectFile: (path: string) => void;
  onSelectFolder?: (path: string) => void;
  onOpenFileInNewTab: (path: string) => void;
  onContextChange: (patch: Partial<FileBrowserContext>) => void;
  onTreeVisibleChange: (visible: boolean) => void;
  onTreeWidthChange: (width: number) => void;
}

function BrowserCollectionFileIcon({ path, className }: { path: string; className?: string }) {
  const notebook = notebookForPath(path, useNotebooks());
  return <CollectionResourceIcon filePath={path} notebookPath={notebook?.path ?? null}
    className={`${className ?? ''} object-contain ${TREE_ICON_COLOR_CLASS}`} loadWhenVisible />;
}

function BrowserFileIcon({ path, className }: { path: string; className?: string }) {
  if (collectionFileKind(path)) return <BrowserCollectionFileIcon path={path} className={className} />;
  if (isMarkdownFilePath(path)) return <NotebookNoteResourceIcon path={path} className={`${className ?? ''} object-contain`} />;
  return <ResourceFileIcon path={path} className={className} />;
}

function BrowserBreadcrumbFolderTree({
  folderPath,
  folderName,
  isRepository,
  activeFilePath,
  onFileSelect,
  onFileOpenInNewTab,
}: {
  folderPath: string;
  folderName: string;
  isRepository?: boolean;
  activeFilePath: string | null;
  onFileSelect: (filePath: string) => void;
  onFileOpenInNewTab: (filePath: string) => void;
}) {
  const tree = useFolderTree(folderPath);

  return (
    <div className="w-[min(236px,calc(100vw-2rem))] overflow-hidden rounded-[inherit]">
      <FolderFileTree
        folderPath={folderPath}
        folderName={folderName}
        fileIcon={BrowserFileIcon}
        folderIcon={ResourceFolderIcon}
        activeFilePath={activeFilePath}
        expandToActiveFile={false}
        layout="content"
        treeViewportClassName="max-h-[min(376px,calc(100vh-7rem))]"
        tree={tree}
        headerLeading={isRepository ? <Package className="mr-1.5 h-3.5 w-3.5 shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" /> : undefined}
        onFileSelect={onFileSelect}
        onFileOpenInNewTab={onFileOpenInNewTab}
      />
    </div>
  );
}

function BrowserBreadcrumbFolderPopover({
  item,
  activeFilePath,
  onFileSelect,
  onFileOpenInNewTab,
}: {
  item: FileBrowserBreadcrumbItem;
  activeFilePath: string | null;
  onFileSelect: (filePath: string) => void;
  onFileOpenInNewTab: (filePath: string) => void;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`打开文件夹 ${item.label}`}
          aria-expanded={open}
          title={item.path}
          className="min-w-0 max-w-[180px] truncate rounded px-1 text-left transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] data-[state=open]:bg-[var(--muted)] data-[state=open]:text-[var(--foreground)]"
        >
          {item.label}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={6}
        className="w-auto overflow-hidden rounded-xl p-0 shadow-[0_8px_30px_-5px_rgb(0_0_0_/_0.28)]"
      >
        {open && (
          <BrowserBreadcrumbFolderTree
            folderPath={item.path}
            folderName={item.label}
            isRepository={item.isRepository}
            activeFilePath={activeFilePath}
            onFileOpenInNewTab={onFileOpenInNewTab}
            onFileSelect={(filePath) => {
              setOpen(false);
              onFileSelect(filePath);
            }}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

function BrowserBreadcrumbCollapsedPopover({
  items,
  activeFilePath,
  onFileSelect,
  onFileOpenInNewTab,
}: {
  items: FileBrowserBreadcrumbItem[];
  activeFilePath: string | null;
  onFileSelect: (filePath: string) => void;
  onFileOpenInNewTab: (filePath: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [selectedFolder, setSelectedFolder] = useState<FileBrowserBreadcrumbItem | null>(null);

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        if (!nextOpen) setSelectedFolder(null);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="显示折叠的文件夹"
          aria-expanded={open}
          title="显示折叠的文件夹"
          className="flex h-5 w-6 items-center justify-center rounded px-1 text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] data-[state=open]:bg-[var(--muted)] data-[state=open]:text-[var(--foreground)]"
        >
          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        side="bottom"
        sideOffset={6}
        className="w-[min(236px,calc(100vw-2rem))] overflow-hidden rounded-xl p-1 shadow-[0_8px_30px_-5px_rgb(0_0_0_/_0.28)]"
      >
        {selectedFolder ? (
          <>
            <button
              type="button"
              onClick={() => setSelectedFolder(null)}
              className="flex h-8 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-[var(--muted)]"
            >
              <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 truncate font-medium">{selectedFolder.label}</span>
            </button>
            <BrowserBreadcrumbFolderTree
              folderPath={selectedFolder.path}
              folderName={selectedFolder.label}
              isRepository={selectedFolder.isRepository}
              activeFilePath={activeFilePath}
              onFileOpenInNewTab={onFileOpenInNewTab}
              onFileSelect={(filePath) => {
                setOpen(false);
                onFileSelect(filePath);
              }}
            />
          </>
        ) : (
          <div className="flex flex-col gap-0.5">
            {items.map((item) => (
              <button
                key={item.path}
                type="button"
                title={item.path}
                onClick={() => setSelectedFolder(item)}
                className="flex h-7 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left text-sm transition-colors hover:bg-[var(--muted)]"
              >
                {item.isRepository
                  ? <Package size={14} className="shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
                  : <FolderSimpleIcon size={14} className="shrink-0" aria-hidden="true" />}
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                <ChevronRight className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

function BrowserBreadcrumbs({
  items,
  activeFilePath,
  onFileSelect,
  onFileOpenInNewTab,
}: {
  items: FileBrowserBreadcrumbItem[];
  activeFilePath: string | null;
  onFileSelect: (filePath: string) => void;
  onFileOpenInNewTab: (filePath: string) => void;
}) {
  const { containerRef, itemRefs, hiddenStart } = useBreadcrumbCollapse({
    signature: breadcrumbSignature(items),
    itemCount: items.length,
    // The collapsed marker is a padded button here, so it reserves more room
    // than the header's bare icon.
    ellipsisWidth: 44,
  });

  const visibleItems = hiddenStart === null
    ? items.map((item, index) => ({ item, index }))
    : [
      { item: items[0], index: 0 },
      ...items.slice(hiddenStart).map((item, offset) => ({ item, index: hiddenStart + offset })),
    ];

  return (
    <div className="relative flex min-w-0 flex-1 items-center">
      <div ref={containerRef} className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden text-sm">
        {visibleItems.map(({ item, index }, visibleIndex) => (
          <Fragment key={`${item.path}-${index}`}>
            <span className={`flex items-center gap-1 ${visibleIndex === 0 || visibleIndex === visibleItems.length - 1
              ? 'min-w-0 shrink'
              : 'shrink-0'}`}>
              {visibleIndex > 0 && <ChevronRight className="h-3 w-3 shrink-0 opacity-60" aria-hidden="true" />}
              {item.type === 'folder' ? (
                <BrowserBreadcrumbFolderPopover
                  item={item}
                  activeFilePath={activeFilePath}
                  onFileOpenInNewTab={onFileOpenInNewTab}
                  onFileSelect={onFileSelect}
                />
              ) : (
                <span className="min-w-0 max-w-[220px] truncate text-[var(--foreground)]" title={item.label}>
                  {item.label}
                </span>
              )}
            </span>
            {hiddenStart !== null && visibleIndex === 0 && (
              <span className="flex shrink-0 items-center gap-1">
                <ChevronRight className="h-3 w-3 opacity-60" aria-hidden="true" />
                <BrowserBreadcrumbCollapsedPopover
                  items={items.slice(1, hiddenStart)}
                  activeFilePath={activeFilePath}
                  onFileSelect={onFileSelect}
                  onFileOpenInNewTab={onFileOpenInNewTab}
                />
              </span>
            )}
          </Fragment>
        ))}
      </div>
      <div aria-hidden="true" className="pointer-events-none absolute left-0 top-0 -z-10 flex w-max items-center gap-1 opacity-0">
        {items.map((item, index) => (
          <span
            key={`${item.path}-${index}`}
            ref={(element) => { itemRefs.current[index] = element; }}
            className="flex shrink-0 items-center gap-1"
          >
            {index > 0 && <ChevronRight className="h-3 w-3 shrink-0" />}
            <span className={`rounded px-1 ${item.type === 'file' ? 'max-w-[220px] truncate' : 'max-w-[180px] truncate'}`}>
              {item.label}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

export function FileBrowserView({ surface: input }: { surface: FileBrowserViewSurface }) {
  const { t } = useI18n();
  const addFolderFromPicker = useAgentWorkspaceStore((state) => state.workspaceActions.addFolderFromPicker);
  const detachFolderFromNotebook = useAgentWorkspaceStore((state) => state.workspaceActions.detachFolderFromNotebook);
  const selectedNotebookId = useNoteStore((state) => state.selectedNotebookId ?? state.selectedNotebook?.id ?? null);
  const legacyNotebookRef = useRef<string | null>(null);
  if (input.restoreNotebookContext && !legacyNotebookRef.current && selectedNotebookId) {
    legacyNotebookRef.current = selectedNotebookId;
  }
  const notebookId = input.restoreNotebookContext ? legacyNotebookRef.current : input.notebookId;
  const workspaceNotebook = useAgentWorkspaceStore((state) =>
    notebookId ? state.workspace.byNotebookId[notebookId] : undefined,
  );
  useEffect(() => {
    if (input.restoreNotebookContext && notebookId) {
      input.onContextChange({ notebookId, restoreNotebookContext: false });
    }
  }, [input.restoreNotebookContext, input.onContextChange, notebookId]);
  const availableFolders = workspaceNotebook?.addDirs
    .filter((directory) => directory.enabled && !directory.missing)
    .map((directory) => directory.path) ?? [];
  const root = input.activeFilePath
    ? resolveFileBrowserRoot(input.activeFilePath, availableFolders)
    : input.folderPath;
  const surface = { ...input, folderPath: root ?? '' };
  const breadcrumbs = markRepositoryBreadcrumbItems(
    root ? resolveFileBrowserBreadcrumbItems(root, input.activeFilePath) : [],
    availableFolders,
  ) ?? [];
  const currentPath = input.activeFilePath ?? input.folderPath ?? '';
  const folderItems = (workspaceNotebook?.addDirs ?? [])
    .filter((directory) => directory.enabled && !directory.missing)
    .map((directory) => {
      const path = directory.path;
      return {
        path,
        name: directory.label,
        missing: directory.missing,
      };
    });

  const handleRemoveFolder = useCallback(async (path: string) => {
    if (!notebookId) return;
    const saved = await detachFolderFromNotebook(notebookId, path);
    if (saved === false) {
      toast.error(t('agent.access.saveFailed'));
      return;
    }
    if (saved === 'not-attached') return;
    const comparable = (value: string) => value.trim().replace(/[\\/]+$/, '').toLowerCase();
    const item = folderItems.find((candidate) => comparable(candidate.path) === comparable(path));
    toast.success(t('agent.access.folderDeleted', { name: item?.name ?? path }));
  }, [detachFolderFromNotebook, folderItems, notebookId, t]);

  const handleAddFolder = useCallback(async () => {
    const result = await addFolderFromPicker(notebookId);
    if (!result.ok) {
      if (result.code === 'already-tracked') {
        toast.error(t('agent.access.alreadyTracked'));
      } else if (result.code === 'save-failed') {
        toast.error(t('agent.access.saveFailed'));
      }
      return;
    }

  }, [addFolderFromPicker, notebookId, t]);

  const handleCopyPath = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(currentPath);
      toast.success(t('memo.fileTree.pathCopied'));
    } catch {
      toast.error(t('memo.fileTree.copyFailed'));
    }
  }, [currentPath, t]);

  const handleOpenWithDefaultApp = useCallback(() => {
    void openPath(currentPath).catch(() => {
      toast.error(t('memo.fileTree.openFailed'));
    });
  }, [currentPath, t]);

  return (
    <div className="flex h-full min-w-0 flex-col">
      {root && (!surface.activeFilePath || (surface.onSelectFolder && surface.sourceMenuEnabled !== false)) && <nav
        aria-label="文件路径"
        className="flex min-w-0 shrink-0 items-center gap-1 border-b border-[color-mix(in_oklch,var(--border)_68%,transparent)] pb-2 pl-4 pr-3 text-xs text-[var(--muted-foreground)]"
      >
        {!surface.activeFilePath && <BrowserBreadcrumbs
          items={breadcrumbs}
          activeFilePath={surface.activeFilePath}
          onFileOpenInNewTab={surface.onOpenFileInNewTab}
          onFileSelect={surface.onSelectFile}
        />}
        {surface.onSelectFolder && surface.sourceMenuEnabled !== false && <DropdownMenu className="shrink-0">
          <DropdownMenuTrigger asChild>
            <Tooltip content={t('memo.fileTree.sourceMenu')}>
              <button
                type="button"
                aria-label={t('memo.fileTree.sourceMenu')}
                className="flex h-6 shrink-0 items-center gap-0.5 rounded-md px-1 text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] data-[state=open]:bg-[var(--muted)]"
              >
                <span>{t('memo.navigation.files')}</span>
                <CaretDownIcon size={10} weight="bold" aria-hidden="true" />
              </button>
            </Tooltip>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="start"
            side="bottom"
            className="min-w-[220px] rounded-xl p-1 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]"
          >
            {folderItems.map((item) => (
              <DropdownMenuItem
                key={item.path}
                title={item.missing ? t('agent.access.pathMissing') : item.path}
                onClick={() => {
                  if (!item.missing) surface.onSelectFolder?.(item.path);
                }}
                onTrailingAction={() => void handleRemoveFolder(item.path)}
                trailingAction={<Trash2 className="h-3 w-3" aria-hidden="true" />}
                trailingActionLabel={t('agent.access.deleteFolder')}
                className={`group h-7 gap-2 rounded-lg px-2 py-0 text-left text-sm hover:bg-[var(--brand)] hover:text-[var(--primary-foreground)] ${item.missing ? 'text-[var(--muted-foreground)]' : ''}`}
              >
                <FolderSimpleIcon size={15} weight={item.missing ? 'regular' : 'fill'} aria-hidden="true" />
                <span className="min-w-0 truncate">{item.name}</span>
              </DropdownMenuItem>
            ))}
            {folderItems.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem
              onClick={() => void handleAddFolder()}
              disabled={!notebookId}
              className="h-7 gap-2 rounded-lg px-2 py-0 text-left text-sm text-[var(--muted-foreground)] hover:bg-[var(--brand)] hover:text-[var(--primary-foreground)]"
            >
              <PlusIcon size={15} weight="regular" aria-hidden="true" />
              {t('memo.fileTree.addFolder')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>}
        <DropdownMenu className="shrink-0">
          <DropdownMenuTrigger asChild>
            <Tooltip content={t('memo.fileTree.moreActions')}>
              <button
                type="button"
                aria-label={t('memo.fileTree.moreActions')}
                className="flex h-4 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] data-[state=open]:text-[var(--foreground)]"
              >
                <CaretDownIcon size={12} weight="bold" aria-hidden="true" />
              </button>
            </Tooltip>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            side="bottom"
            className="min-w-[160px] rounded-xl p-1 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]"
          >
            <DropdownMenuItem
              onClick={() => void handleCopyPath()}
              className="h-7 items-center justify-start rounded-lg px-2 py-0 text-left text-sm hover:bg-[var(--brand)] hover:text-[var(--primary-foreground)]"
            >
              {t('memo.fileTree.copyPath')}
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={handleOpenWithDefaultApp}
              className="h-7 items-center justify-start rounded-lg px-2 py-0 text-left text-sm hover:bg-[var(--brand)] hover:text-[var(--primary-foreground)]"
            >
              {t('memo.fileTree.openDefaultApp')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {surface.fileTreeEnabled !== false && (
          <button
            type="button"
            aria-label={surface.fileTreeVisible ? '关闭文件树' : '展开文件树'}
            title={surface.fileTreeVisible ? '关闭文件树' : '展开文件树'}
            aria-pressed={surface.fileTreeVisible}
            onClick={() => surface.onTreeVisibleChange(!surface.fileTreeVisible)}
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md transition-colors ${surface.fileTreeVisible
              ? 'bg-[var(--muted)] text-[var(--foreground)]'
              : 'text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]'}`}
          >
            <FolderSimpleIcon className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </nav>}
      <div className="relative flex min-h-0 min-w-0 flex-1">
        <div className="min-w-0 flex-1">
          {surface.content ?? (
            <div className="flex h-full items-center justify-center px-8 text-center text-sm text-[var(--muted-foreground)]">
              从右侧文件树选择文件
            </div>
          )}
        </div>
        {root && surface.fileTreeEnabled !== false && <BrowserFileBrowserTreePane
          surface={surface}
          onRequestClose={() => surface.onTreeVisibleChange(false)}
          onFileOpenInNewTab={surface.onOpenFileInNewTab}
          onFileSelect={(filePath) => surface.onSelectFile(filePath)}
        />}
      </div>
    </div>
  );
}

/**
 * Own the tree state separately from the document surface. Directory events
 * can then update a visible tree without rerendering the open document.
 * The component stays mounted while the panel is hidden, so its active-tab
 * watcher and lazy-tree cache survive the toolbar toggle.
 */
function BrowserFileBrowserTreePane({
  surface,
  onRequestClose,
  onFileSelect,
  onFileOpenInNewTab,
}: {
  surface: FileBrowserViewSurface & { folderPath: string };
  onRequestClose: () => void;
  onFileSelect: (filePath: string) => void;
  onFileOpenInNewTab: (filePath: string) => void;
}) {
  const setTreeWidth = surface.onTreeWidthChange;
  const tree = useFolderTree(surface.folderPath);
  const refreshDirectoriesRef = useRef(tree.refreshDirectories);
  refreshDirectoriesRef.current = tree.refreshDirectories;
  const [isResizing, setIsResizing] = useState(false);
  const resizeStartRef = useRef({ x: 0, width: surface.fileTreeWidth });

  // BrowserColumn only mounts the active surface. Keep this lease at the
  // surface level so switching tabs stops the recursive watcher even when the
  // file-tree panel itself is currently closed.
  useEffect(() => {
    let disposed = false;
    let leaseId: string | null = null;
    const rootPath = canonicalDirectoryPath(surface.folderPath);
    const unlisten = subscribe<FileBrowserDirectoriesChangedEvent>(
      FILE_BROWSER_DIRECTORIES_CHANGED_EVENT,
      (payload) => {
        if (disposed || canonicalDirectoryPath(payload.rootPath) !== rootPath) return;
        if (leaseId && payload.leaseId !== leaseId) return;
        if (tree.ignoreCollectionPathEvents(payload.paths)) return;
        void refreshDirectoriesRef.current(payload.directories);
      },
    );

    void files.watchRoot(surface.folderPath)
      .then((nextLeaseId) => {
        if (disposed) {
          void files.unwatchRoot(nextLeaseId).catch((error) => {
            fileBrowserLogger.warn('releasing late directory watcher failed', { error });
          });
          return;
        }
        leaseId = nextLeaseId;
      })
      .catch((error) => {
        if (!disposed) {
          fileBrowserLogger.warn('registering directory watcher failed', {
            folderPath: surface.folderPath,
            error,
          });
        }
      });

    return () => {
      disposed = true;
      unlisten();
      if (leaseId) {
        void files.unwatchRoot(leaseId).catch((error) => {
          fileBrowserLogger.warn('releasing directory watcher failed', { error });
        });
      }
    };
  }, [surface.folderPath]);

  useEffect(() => {
    if (!isResizing) return;
    const onMove = (event: PointerEvent) => {
      setTreeWidth(resizeStartRef.current.width + resizeStartRef.current.x - event.clientX);
    };
    const stop = () => setIsResizing(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', stop, { once: true });
    window.addEventListener('pointercancel', stop, { once: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
    };
  }, [isResizing, setTreeWidth]);

  if (!surface.fileTreeVisible) return null;

  return (
    <div
      className="relative shrink-0 border-l border-[color-mix(in_oklch,var(--border)_68%,transparent)]"
      style={{ width: surface.fileTreeWidth }}
    >
      <div
        role="separator"
        aria-label="调整文件树宽度"
        aria-orientation="vertical"
        onPointerDown={(event) => {
          event.preventDefault();
          resizeStartRef.current = { x: event.clientX, width: surface.fileTreeWidth };
          setIsResizing(true);
        }}
        className="absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize"
      />
      <FolderFileTree
        folderPath={surface.folderPath}
        folderName={surface.folderPath.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? surface.folderPath}
        fileIcon={BrowserFileIcon}
        folderIcon={ResourceFolderIcon}
        embedded
        activeFilePath={surface.activeFilePath}
        tree={tree}
        onRequestClose={onRequestClose}
        onFileOpenInNewTab={onFileOpenInNewTab}
        onFileSelect={(filePath) => onFileSelect(filePath)}
      />
    </div>
  );
}
