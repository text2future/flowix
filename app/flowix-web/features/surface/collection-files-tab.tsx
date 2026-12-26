'use client';

/**
 * 集合的「文件树」tab ── 内容就是集合所在目录里的**一层**文件夹与文件。
 *
 * 这个 tab 只属于**文件夹类型的集合**（外壳按 `folderPath` 入口判定），并且还要
 * `.index.yaml` 的 `payload.file_tree` 标记为真。直接打开集合文件时不渲染它，
 * 所以根目录一定是文件夹本身。
 *
 * 刻意不做树形展开：文件夹没有折叠箭头、也不在当前列表里就地展开，点一下直接进入
 * 该文件夹自己的集合视图（同一套外壳、同一套 tab），层级导航交给视图本身完成，
 * 所以这里永远只渲染一层。
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type UIEvent } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronDown } from 'lucide-react';
import { GridFourIcon, ListIcon } from '@phosphor-icons/react';
import { collections, dialogs, files } from '@platform/tauri/client';
import type { CollectionChangedEvent, DocTreeItem, FileBrowserDirectoriesChangedEvent } from '@platform/tauri/client';
import { CollectionResourceIcon } from '@features/collection/public/appearance-api';
import { ContentIcon, HtmlFileIcon } from '@features/content/public/content-api';
import { treeEntryPresentation } from '@features/content/public/tree-entry-api';
import { createPropertySvgIcon } from '@features/document/public/property-type-icon-api';
import { NOTE_COLOR_HEX, NotebookNoteIcon, useNoteMetadata } from '@features/memo/public/tree-metadata-api';
import { MemoCreateMenu, useNotebookTreeCreation, useNotebookTreeSections } from '@features/memo/public/tree-menu-api';
import { openSurfaceAtPosition } from '@features/workspace/public/open-surface-api';
import { openFolderCollectionFromFolder } from '@features/workspace/public/main-window-api';
import { TREE_ICON_COLOR_CLASS } from '@shared/ui/tree-icon-color';
import { createLogger } from '@/lib/logger';
import { useI18n } from '@/lib/i18n';
import { describeError } from '@/lib/friendly-error-message';
import { formatUpdatedAt } from '@/lib/collection-updated-time';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { canonicalDirectoryPath, canonicalPath, isPathInDirectory, joinNotebookMemoPath, notebookRelativeDirectoryPath, parentDirectoryPath, samePath } from '@/lib/path';
import { subscribeNotebookChanges } from '@platform/tauri/notebook-change-events';
import { subscribe } from '@platform/tauri/event-bus';
import type { NoteTemplate } from '@features/memo/public/note-creation-api';
import { Tooltip } from '@shared/ui/tooltip';
import { DropdownMenu, DropdownMenuTrigger } from '@shared/ui/dropdown-menu';
import { OverlayScrollbar } from '@shared/ui/overlay-scrollbar';
import { CollectionFileGalleryCard } from './collection-file-gallery-card';
import { CollectionFileRowMenu } from './collection-file-row-menu';
import { useFolderLayout } from './use-folder-layout';
import { useCollectionFileWindow } from './use-collection-file-window';
import { useCollectionDirectoryListing } from './use-collection-directory-listing';
import { CollectionActionsPortal, type CollectionActionsHost } from '@shared/ui/collection-actions';
import { CollectionAreaMenu } from '@shared/ui/collection-area-menu';
import { filesAreaMenuItems } from '@shared/ui/collection-area-menu-items';
import folderIcon from '@/assets/folder-outline.svg?raw';
import folderIconDefault from '@/assets/folder-outline-default.svg?raw';
import type { SurfacePresentationUpdate } from '@features/workspace/public/surface-api';
import type { WorkspaceSurfaceRenderContext } from './workspace-surface-renderer-contract';

type SortField = 'name' | 'modifiedMs' | 'sizeBytes';
type FileSort = { field: SortField; direction: 'asc' | 'desc' } | null;

const logger = createLogger('collection-files-tab');
const CHANGE_BATCH_MS = 150;
const GALLERY_PAGE_SIZE = 60;

interface CollectionRowIdentity {
  relativePath: string;
  collectionId: string | null;
  pinned?: boolean;
  identityConflict?: boolean;
}

interface CollectionIdentityPaths {
  tables: ReadonlyMap<string, CollectionRowIdentity>;
  mediaLibraries: ReadonlyMap<string, CollectionRowIdentity>;
  workDocuments: ReadonlyMap<string, CollectionRowIdentity>;
}

const EMPTY_COLLECTION_IDENTITY_PATHS: CollectionIdentityPaths = {
  tables: new Map(),
  mediaLibraries: new Map(),
  workDocuments: new Map(),
};

function collectionPathMap(notebookPath: string, items: readonly CollectionRowIdentity[]): Map<string, CollectionRowIdentity> {
  return new Map(items.flatMap((item) => {
    const path = joinNotebookMemoPath(notebookPath, item.relativePath);
    return path ? [[canonicalPath(path), item] as const] : [];
  }));
}

function presentationForItem(item: DocTreeItem, paths: CollectionIdentityPaths) {
  const itemPath = canonicalPath(item.fullPath);
  return treeEntryPresentation(item, {
    hasTableIdentity: paths.tables.has(itemPath),
    hasMediaLibraryIdentity: paths.mediaLibraries.has(itemPath),
    workDocumentsCollection: paths.workDocuments.has(itemPath),
  });
}

function fileSizeLabel(item: DocTreeItem): string {
  if (item.type === 'folder' || item.sizeBytes == null) return '';
  const bytes = item.sizeBytes;
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)) - 1, units.length - 1);
  return `${Number((bytes / 1024 ** (unitIndex + 1)).toFixed(1))} ${units[unitIndex]}`;
}

/** 文件树行图标与侧边栏共用图标分类、笔记元数据；图标占位与数据库表格保持一致。 */
function TreeRowIcon({ item, notebookPath, notebookId, presentation, isDefaultFolder }: {
  item: DocTreeItem;
  notebookPath: string | null;
  notebookId: string | null;
  presentation: ReturnType<typeof treeEntryPresentation>;
  isDefaultFolder: boolean;
}) {
  const isFolder = item.type === 'folder';
  const { isNote, isHiddenFolder, iconKind } = presentation;
  const noteMetadata = useNoteMetadata(item.fullPath, item.memoMeta, isNote);
  const noteIcon = isNote ? noteMetadata?.icon?.trim() || null : null;
  const noteColors = isNote ? noteMetadata?.colors ?? [] : [];
  const folderDefault = <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center"
    dangerouslySetInnerHTML={{ __html: isDefaultFolder ? folderIconDefault : folderIcon }} />;
  let icon: ReactNode;
  if (isFolder) {
    icon = <CollectionResourceIcon folderPath={item.fullPath} notebookPath={notebookPath} notebookId={notebookId}
      className="h-[18px] w-[18px] shrink-0 object-contain" folderDefault={folderDefault} />;
  } else if (iconKind === 'collection') {
    icon = <CollectionResourceIcon filePath={item.fullPath} notebookPath={notebookPath}
      className="h-[18px] w-[18px] shrink-0 object-contain" />;
  } else if (isNote) {
    icon = <NotebookNoteIcon icon={noteIcon} className="h-[18px] w-[18px] shrink-0 object-contain"
      defaultClassName="notebook-file-tree__default-file-icon" />;
  } else if (iconKind === 'html') {
    icon = <HtmlFileIcon className="h-[18px] w-[18px] shrink-0" />;
  } else {
    icon = <ContentIcon content={{ kind: 'file', path: item.name }} className="h-[18px] w-[18px] shrink-0" />;
  }

  return <>
    <span aria-hidden="true" className={cn(
      'relative flex h-5 w-5 shrink-0 items-center justify-center',
      TREE_ICON_COLOR_CLASS,
      isHiddenFolder && 'opacity-50',
    )}>{icon}</span>
    {noteColors.length > 0 && (
      <span aria-label="Note colors" className="inline-flex h-6 shrink-0 items-center justify-center gap-0.5">
        {noteColors.map((color) => (
          <span key={color} aria-hidden="true" className="h-2 w-2 rounded-full" style={{ backgroundColor: NOTE_COLOR_HEX[color] }} />
        ))}
      </span>
    )}
  </>;
}

/**
 * 表头列的「字段类型图标」── 与表格表头同源（`createPropertySvgIcon`）：
 * 笔记列用 `note`，更新时间列用 `date`。图标用 18px 绘制并放在 20px 宿主里，
 * 与数据库表格的字段图标占位一致。
 */
function HeaderTypeIcon({ kind }: { kind: 'note' | 'date' | 'number' }) {
  const hostRef = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const icon = createPropertySvgIcon(kind);
    hostRef.current?.replaceChildren(icon);
    return () => icon.remove();
  }, [kind]);
  return <span ref={hostRef} aria-hidden="true" className="inline-flex h-5 w-5 shrink-0 items-center justify-center" />;
}

/**
 * 文件树 tab ── 单层列表，点文件夹进它自己的集合视图，不含任何集合配置。
 */
export function CollectionFilesTab({ rootPath, notebookId, notebookPath, collectionId, actionsHost, emptyMessageKey = 'collection.emptyFolder', host, reportPresentation, editable = true, active = true }: {
  rootPath: string;
  notebookId: string | null;
  notebookPath: string | null;
  collectionId?: string | null;
  actionsHost?: CollectionActionsHost;
  emptyMessageKey?: 'collection.emptyFolder' | 'collection.emptyFiles';
  host: WorkspaceSurfaceRenderContext['host'];
  reportPresentation?: (update: SurfacePresentationUpdate) => void;
  editable?: boolean;
  active?: boolean;
}) {
  const { t, language } = useI18n();
  const identity = JSON.stringify([notebookId, notebookPath, collectionId ?? rootPath]);
  const [folderLayout, setLayout] = useFolderLayout();
  const layout = actionsHost ? folderLayout : 'list';
  const [galleryLimit, setGalleryLimit] = useState(GALLERY_PAGE_SIZE);
  const [addingNote, setAddingNote] = useState(false);
  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  const [createViewsExpanded, setCreateViewsExpanded] = useState(false);
  const { items, reload } = useCollectionDirectoryListing(identity, rootPath);
  const [collectionRefreshToken, setCollectionRefreshToken] = useState(0);
  const refreshCollectionIdentities = useCallback(() => {
    setCollectionRefreshToken((token) => token + 1);
  }, []);
  const wasActive = useRef(active);
  useEffect(() => {
    if (active && !wasActive.current) {
      reload();
      refreshCollectionIdentities();
    }
    wasActive.current = active;
  }, [active, refreshCollectionIdentities, reload]);
  const [collectionIdentityPaths, setCollectionIdentityPaths] = useState(EMPTY_COLLECTION_IDENTITY_PATHS);
  const [defaultCreateFolder, setDefaultCreateFolder] = useState<string | null>(null);
  const defaultCreateFolderPath = useMemo(() => defaultCreateFolder && notebookPath
    ? joinNotebookMemoPath(notebookPath, defaultCreateFolder)
    : null, [defaultCreateFolder, notebookPath]);

  useEffect(() => {
    setCollectionIdentityPaths(EMPTY_COLLECTION_IDENTITY_PATHS);
  }, [notebookId, notebookPath]);

  useEffect(() => {
    if (!notebookId || !notebookPath) {
      setCollectionIdentityPaths(EMPTY_COLLECTION_IDENTITY_PATHS);
      return;
    }
    let active = true;
    void Promise.all([
      files.listTableDocuments(notebookId),
      files.listMediaLibraries(notebookId),
      collections.list(notebookId, 'work_documents'),
    ]).then(([tables, mediaLibraries, workDocuments]) => {
      if (!active) return;
      setCollectionIdentityPaths({
        tables: collectionPathMap(notebookPath, tables),
        mediaLibraries: collectionPathMap(notebookPath, mediaLibraries),
        workDocuments: collectionPathMap(notebookPath, workDocuments),
      });
    }).catch((error) => {
      logger.warn('loading collection identities for file rows failed', { error, notebookId });
      if (active) setCollectionIdentityPaths(EMPTY_COLLECTION_IDENTITY_PATHS);
    });
    return () => { active = false; };
  }, [notebookId, notebookPath, collectionRefreshToken]);

  useEffect(() => {
    if (!notebookId || !notebookPath) {
      setDefaultCreateFolder(null);
      return;
    }
    let active = true;
    setDefaultCreateFolder(null);
    const refreshDefaultFolder = () => {
      void files.getNotebookViewPreferences(notebookPath)
        .then((preferences) => {
          if (active) setDefaultCreateFolder(preferences.defaultCreateFolder ?? null);
        })
        .catch((error) => {
          logger.warn('loading default note folder for collection files failed', { error, notebookId });
          if (active) setDefaultCreateFolder(null);
        });
    };
    refreshDefaultFolder();
    const unsubscribe = subscribe<{ notebookPath: string; defaultCreateFolderChanged: boolean }>(
      'notebook-view-preferences-changed',
      (event) => {
        if (!event.defaultCreateFolderChanged
          || canonicalDirectoryPath(event.notebookPath) !== canonicalDirectoryPath(notebookPath)) return;
        refreshDefaultFolder();
      },
    );
    return () => { active = false; unsubscribe(); };
  }, [notebookId, notebookPath]);

  useEffect(() => {
    if (!active || !notebookId || !notebookPath) return;
    const root = canonicalDirectoryPath(rootPath);
    let reloadTimer: ReturnType<typeof setTimeout> | undefined;
    let collectionTimer: ReturnType<typeof setTimeout> | undefined;
    const scheduleReload = () => {
      if (reloadTimer !== undefined) return;
      reloadTimer = setTimeout(() => { reloadTimer = undefined; reload(); }, CHANGE_BATCH_MS);
    };
    const scheduleCollections = () => {
      if (collectionTimer !== undefined) return;
      collectionTimer = setTimeout(() => { collectionTimer = undefined; refreshCollectionIdentities(); }, CHANGE_BATCH_MS);
    };
    const stopCollections = subscribe<CollectionChangedEvent>('collection-changed', (event) => {
      if (event.notebookId !== notebookId) return;
      const paths = [event.relativePath, event.previousRelativePath].map((path) => joinNotebookMemoPath(notebookPath, path));
      const moved = event.directoryMove;
      const movedPaths = moved ? [moved.relativePath, moved.previousRelativePath].map((path) => joinNotebookMemoPath(notebookPath, path)) : [];
      const affectsRoot = paths.some((path) => path && samePath(parentDirectoryPath(path, notebookPath), root))
        || movedPaths.some((path) => path && (samePath(parentDirectoryPath(path, notebookPath), root) || isPathInDirectory(root, path)));
      if (affectsRoot) {
        scheduleReload();
        scheduleCollections();
      }
    });
    // Use the notebook root so this lease shares the native recursive watcher
    // with the sidebar. Only changes to this directory or an immediate child
    // can affect the visible rows or their folder modification times.
    let disposed = false;
    let leaseId: string | null = null;
    const stopDirectories = subscribe<FileBrowserDirectoriesChangedEvent>('file-browser-directories-changed', (event) => {
      if (disposed || !leaseId || event.leaseId !== leaseId || !samePath(event.rootPath, notebookPath)) return;
      const affected = event.directories.some((directory) => samePath(directory, root)
        || (!samePath(directory, notebookPath) && samePath(parentDirectoryPath(directory, notebookPath), root)));
      if (!affected) return;
      scheduleReload();
      if (event.paths?.some((path) => samePath(parentDirectoryPath(path, notebookPath), root)
        && /\.(?:index|table|lib|workdocs)\.ya?ml$/i.test(path))) scheduleCollections();
    }, { onListenerReady: scheduleReload });
    void files.watchRoot(notebookPath).then((nextLeaseId) => {
      if (disposed) {
        void files.unwatchRoot(nextLeaseId).catch((error) => logger.warn('releasing late file watcher failed', { error }));
        return;
      }
      leaseId = nextLeaseId;
      // Reconcile anything that changed between the initial read and the lease.
      scheduleReload();
    }).catch((error) => {
      if (!disposed) logger.warn('registering collection files watcher failed', { error, notebookPath });
    });
    const stop = subscribeNotebookChanges((event) => {
      if (event.notebookId !== notebookId) return;
      if (event.kind === 'query-invalidated' && !event.relativePath) {
        scheduleReload();
        scheduleCollections();
        return;
      }
      const paths = event.kind === 'path-moved'
        ? [event.previousRelativePath, event.relativePath]
        : [event.relativePath];
      const pathsInRoot = paths.filter((relativePath): relativePath is string => {
        if (relativePath === null) return false;
        const path = joinNotebookMemoPath(notebookPath, relativePath);
        return path !== null && (samePath(path, root) || samePath(parentDirectoryPath(path, notebookPath), root));
      });
      // Creating, deleting or moving a direct child's contents changes that
      // folder's mtime, which is visible in the current table.
      const changesChildFolder = (event.kind === 'resource-created' || event.kind === 'resource-deleted' || event.kind === 'path-moved')
        && paths.some((relativePath) => {
          const path = joinNotebookMemoPath(notebookPath, relativePath);
          if (!path) return false;
          const parent = parentDirectoryPath(path, notebookPath);
          return !samePath(parent, root) && samePath(parentDirectoryPath(parent, notebookPath), root);
        });
      if (pathsInRoot.length > 0 || changesChildFolder) {
        scheduleReload();
        if (pathsInRoot.some((relativePath) => /\.(?:index|table|lib|workdocs)\.ya?ml$/i.test(relativePath))) {
          scheduleCollections();
        }
      }
    });
    return () => {
      disposed = true;
      stop();
      stopCollections();
      stopDirectories();
      if (leaseId) void files.unwatchRoot(leaseId).catch((error) => logger.warn('releasing file watcher failed', { error }));
      if (reloadTimer !== undefined) clearTimeout(reloadTimer);
      if (collectionTimer !== undefined) clearTimeout(collectionTimer);
    };
  }, [active, notebookId, notebookPath, refreshCollectionIdentities, reload, rootPath]);
  const headerScrollerRef = useRef<HTMLDivElement>(null);

  // Only the active panel receives the reporter. Re-publish when a retained
  // panel becomes active so another tab's loading state cannot linger.
  useEffect(() => {
    reportPresentation?.({ state: items === null
      ? { status: 'loading', loadingMode: 'blocking', retainContent: true }
      : { status: 'ready' } });
  }, [items, reportPresentation]);

  const [sort, setSort] = useState<FileSort>(null);
  useEffect(() => { setSort(null); }, [identity]);
  const rows = useMemo(() => items?.map((item) => ({
    item,
    presentation: presentationForItem(item, collectionIdentityPaths),
  })) ?? null, [collectionIdentityPaths, items]);
  const sortedItems = useMemo(() => {
    if (!rows) return null;
    const collator = new Intl.Collator(language, { numeric: true, sensitivity: 'base' });
    return rows.slice().sort((a, b) => {
      const folders = Number(b.item.type === 'folder') - Number(a.item.type === 'folder');
      if (folders) return folders;
      if (!sort) return 0;
      const direction = sort.direction === 'asc' ? 1 : -1;
      if (sort.field === 'name') return direction * collator.compare(
        a.presentation.displayName, b.presentation.displayName,
      );
      if (sort.field === 'sizeBytes' && a.item.type === 'folder') return 0;
      const left = a.item[sort.field];
      const right = b.item[sort.field];
      // Missing metadata stays last within its group in either direction.
      if (left == null || right == null) return left == null ? (right == null ? 0 : 1) : -1;
      return direction * (left - right);
    });
  }, [rows, sort, language]);

  const { bodyRef, visibleRows, trailingRows, rowHeight, setFocusedRowId } = useCollectionFileWindow(layout === 'list' ? sortedItems : null);

  const renderHeader = (field: SortField, kind: 'note' | 'date' | 'number', label: string) => {
    const direction = sort?.field === field ? sort.direction : null;
    const Icon = direction === 'asc' ? ArrowUp : direction === 'desc' ? ArrowDown : ArrowUpDown;
    return <th scope="col" role="columnheader" aria-sort={direction === 'asc' ? 'ascending' : direction === 'desc' ? 'descending' : 'none'} className="group/table-column bg-[var(--document-bg)] p-0 text-left font-normal">
      <div className="flex min-w-0 items-center transition-colors hover:bg-[var(--muted)]">
      <button type="button" onClick={() => setSort((current) => current?.field === field
        ? current.direction === 'asc' ? { field, direction: 'desc' } : null
        : { field, direction: 'asc' })}
        className="collection-files-table__cell-content group flex min-w-0 items-center gap-x-1.5 text-left text-[var(--muted-foreground)] hover:text-[var(--foreground)] focus-visible:outline focus-visible:outline-[var(--brand)]">
        <HeaderTypeIcon kind={kind} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <Icon aria-hidden="true" className={`ml-auto h-3.5 w-3.5 shrink-0 ${direction ? 'text-[var(--brand)]' : 'opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100'}`} />
      </button>
      </div>
    </th>;
  };

  const openItem = useCallback(async (item: DocTreeItem, inRightColumn = false) => {
    if (!notebookId || !notebookPath) return;
    try {
      // 文件夹＝另一层集合视图。这里与**侧边栏点文件夹完全同一条逻辑**
      // （`openFolderCollectionFromFolder` → `folder-collection` 外壳）：
      // 该文件夹已有集合就直接看到它，还没有就先看到文件树，点域 tab 时就地建齐。
      if (item.type === 'folder') {
        await openFolderCollectionFromFolder(notebookId, item.fullPath, host);
        return;
      }
      const target = item.resourceKind === 'image' || item.resourceKind === 'video'
        ? { kind: 'media' as const, filePath: item.fullPath, notebookId, notebookPath, resourceKind: item.resourceKind }
        : { kind: 'external' as const, path: item.fullPath, scopePath: notebookPath, transitionId: null };
      if (inRightColumn) await openSurfaceAtPosition({ index: 1, target });
      else {
        const { openSurfaceInColumn } = await import('@features/workspace/public/session-opening-api');
        await openSurfaceInColumn({ columnId: host, target });
      }
    } catch (error) {
      toast.error(describeError(error, t, 'collection.openFailed'));
    }
  }, [host, notebookId, notebookPath, t]);

  const canEdit = editable && Boolean(notebookId && notebookPath);

  /** 新建笔记 → 落在本层目录并直接打开（与工作表「新建笔记」同一条链路）。 */
  const createNoteAtPath = useCallback(async (directory = rootPath, templateId?: string) => {
    if (!notebookId || !notebookPath) return;
    const parent = notebookRelativeDirectoryPath(notebookPath, directory);
    if (parent === null) return;
    try {
      const { createShellNote, createShellNoteFromTemplate } = await import('@features/memo/public/note-creation-api');
      const created = templateId
        ? await createShellNoteFromTemplate(templateId, notebookId, parent)
        : await createShellNote(notebookId, parent);
      reload();
      const { openSurfaceInColumn } = await import('@features/workspace/public/session-opening-api');
      await openSurfaceInColumn({
        columnId: host,
        target: { kind: 'external', path: created.path, scopePath: notebookPath, transitionId: null },
        options: { initialFocus: 'title', notebookId },
      });
    } catch (error) {
      toast.error(describeError(error, t, 'memo.fileTree.createFailed'));
    }
  }, [host, notebookId, notebookPath, reload, rootPath, t]);

  /**
   * 新建文件夹 ── 就地在列表末尾开一行输入（与侧边栏文件树的新建行同一套交互：
   * 名字由用户敲，回车 / 失焦提交，Esc 取消），而不是先建一个「未命名文件夹」。
   */
  const [folderDraft, setFolderDraft] = useState<string | null>(null);
  const draftInputRef = useRef<HTMLInputElement>(null);
  const submitFolderDraft = useCallback(async () => {
    const name = folderDraft?.trim() ?? '';
    setFolderDraft(null);
    if (!name) return;
    try {
      await files.createFolder(rootPath, name);
      reload();
    } catch (error) {
      logger.warn('creating collection folder failed', { error, name, rootPath });
      toast.error(String(error).includes('FILE_EXISTS')
        ? t('memo.fileTree.nameConflict')
        : t('memo.fileTree.createFailed'));
    }
  }, [folderDraft, reload, rootPath, t]);

  /** 导入文件… → 复制到本层目录（与侧边栏文件树的导入同一条 IPC）。 */
  const importFiles = useCallback(async (directory = rootPath) => {
    if (!notebookPath) return;
    const selected = await dialogs.selectFiles({ multiple: true });
    if (!selected?.length) return;
    let failed = 0;
    for (const sourcePath of selected) {
      try {
        await files.importFile(sourcePath, directory, notebookPath);
      } catch (error) {
        failed += 1;
        logger.warn('importing file into collection folder failed', { error, sourcePath, rootPath });
      }
    }
    reload();
    refreshCollectionIdentities();
    if (failed) toast.error(t('collection.areaMenu.importFilesFailed', { count: failed }));
  }, [notebookPath, refreshCollectionIdentities, reload, rootPath, t]);

  /** 导入文件夹… → 整个目录复制进来，导入期间给一条常驻进度提示。 */
  const importFolder = useCallback(async (directory = rootPath) => {
    if (!notebookPath) return;
    const sourceDirectoryPath = await dialogs.selectImportDirectory();
    if (!sourceDirectoryPath) return;
    const progressToastId = toast.info(t('memo.fileTree.importFolderInProgress'), { duration: Number.POSITIVE_INFINITY });
    try {
      await files.importFolder(sourceDirectoryPath, directory, notebookPath);
      reload();
      refreshCollectionIdentities();
      toast.success(t('memo.fileTree.importFolderSuccess'));
    } catch (error) {
      logger.warn('importing folder into collection folder failed', { error, sourceDirectoryPath, rootPath });
      toast.error(t('memo.fileTree.importFolderFailed'));
    } finally {
      toast.dismiss(progressToastId);
    }
  }, [notebookPath, refreshCollectionIdentities, reload, rootPath, t]);

  const refreshRows = useCallback(async () => {
    reload();
    refreshCollectionIdentities();
  }, [reload, refreshCollectionIdentities]);
  const creation = useNotebookTreeCreation({
    notebookId: canEdit ? notebookId : null,
    notebookPath: notebookPath ?? '',
    refreshTables: refreshRows,
    refreshMediaLibraries: refreshRows,
    refreshWorkDocumentCollections: refreshRows,
  });
  const { pinnedFolders, updatePinnedFolders } = useNotebookTreeSections(canEdit ? notebookId : null, active);
  const relativeFolder = (path: string) => notebookRelativeDirectoryPath(notebookPath ?? '', path);
  const toggleFolderPin = async (path: string) => {
    const relative = relativeFolder(path);
    if (!relative) return;
    try {
      await updatePinnedFolders((paths) => paths.some((entry) => samePath(entry, relative))
        ? paths.filter((entry) => !samePath(entry, relative))
        : [relative, ...paths]);
    } catch {
      toast.error(t('memo.fileTree.pinnedFolderSaveFailed'));
    }
  };
  const toggleDefaultFolder = async (path: string) => {
    const relative = relativeFolder(path);
    if (!notebookPath || !relative) return;
    const next = defaultCreateFolder === relative ? null : relative;
    try {
      await files.setNotebookViewPreferences(notebookPath, { defaultCreateFolder: next });
      setDefaultCreateFolder(next);
      toast.success(t(next ? 'memo.fileTree.defaultCreateFolderSet' : 'memo.fileTree.defaultCreateFolderCleared'));
    } catch {
      toast.error(t('memo.fileTree.preferenceSaveFailed'));
    }
  };
  const toggleFilePin = async (item: DocTreeItem, identity: CollectionRowIdentity | undefined, pinned: boolean) => {
    if (!notebookId || !notebookPath) return;
    try {
      if (identity?.collectionId) await files.setCollectionPinned(notebookId, identity.collectionId, pinned);
      else await files.setDocumentPinned(item.fullPath, notebookPath, pinned);
      await refreshRows();
    } catch {
      toast.error(t(pinned ? 'document.command.pinFailed' : 'document.command.unpinFailed'));
    }
  };
  const repairIdentity = (identity: CollectionRowIdentity | undefined) => identity
    ? { identityConflict: identity.identityConflict, onMakeIdentityUnique: canEdit && notebookId && identity.identityConflict ? () => {
      void collections.makeIdentityUnique(notebookId, identity.relativePath).then(refreshRows)
        .catch((error) => toast.error(describeError(error, t, 'errors.friendly.saveFailed')));
    } : undefined } : undefined;

  const areaMenuItems = useMemo(() => filesAreaMenuItems({
    t,
    onCreateNote: canEdit ? () => { void createNoteAtPath(); } : undefined,
    onCreateFolder: canEdit ? () => setFolderDraft('') : undefined,
    onImportFiles: canEdit ? () => { void importFiles(); } : undefined,
    onImportFolder: canEdit ? () => { void importFolder(); } : undefined,
  }), [canEdit, createNoteAtPath, importFiles, importFolder, t]);

  /** 行的更新时间 ── 今天 / 昨天 / 具体日期，精确到分钟；悬停显示完整值。 */
  const updatedLabel = (item: DocTreeItem): string => (item.modifiedMs ? formatUpdatedAt(item.modifiedMs, language, t) : '');
  const syncHeaderScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    if (headerScrollerRef.current) headerScrollerRef.current.scrollLeft = event.currentTarget.scrollLeft;
  }, []);

  const renderColumns = () => <colgroup>
    {/* Match the database table's default primary/date/number/action grid. */}
    <col style={{ width: '15rem' }} />
    <col style={{ width: '7.5rem' }} />
    <col style={{ width: '7.5rem' }} />
    <col style={{ width: '7.5rem' }} />
  </colgroup>;

  const renderItemMenu = (item: DocTreeItem, presentation: ReturnType<typeof treeEntryPresentation>, isDefaultFolder: boolean) => {
    const itemPath = canonicalPath(item.fullPath);
    const table = collectionIdentityPaths.tables.get(itemPath);
    const media = collectionIdentityPaths.mediaLibraries.get(itemPath);
    const work = collectionIdentityPaths.workDocuments.get(itemPath);
    const identity = table ?? media ?? work;
    const canPinFile = canEdit && item.type !== 'folder' && !presentation.isNote
      && (presentation.iconKind !== 'collection' || Boolean(identity?.collectionId && !identity.identityConflict));
    return <CollectionFileRowMenu
      item={item} notebookId={notebookId ?? undefined} notebookPath={notebookPath ?? ''}
      parentPath={rootPath} canEdit={canEdit} onChange={refreshRows}
      onOpenInNewTab={() => void openItem(item, true)}
      onCreateNote={(path) => void createNoteAtPath(path)}
      onCreateView={creation.openNewTableDialog}
      onCreateMediaLibrary={creation.handleCreateMediaLibraryAtPath}
      onCreateWorkDocuments={creation.openNewWorkDocumentsDialog}
      onImportFiles={(path) => void importFiles(path)}
      onImportFolder={(path) => void importFolder(path)}
      isDefaultFolder={isDefaultFolder}
      onSetDefaultFolder={canEdit ? toggleDefaultFolder : undefined}
      isPinnedFolder={item.type === 'folder' && pinnedFolders.some((path) => samePath(path, relativeFolder(item.fullPath) ?? ''))}
      onTogglePinnedFolder={canEdit && item.type === 'folder' ? toggleFolderPin : undefined}
      pinned={identity?.pinned ?? item.pinned}
      onTogglePinned={canPinFile ? (pinned) => toggleFilePin(item, identity, pinned) : undefined}
      tableDocumentIdentity={repairIdentity(table)}
      mediaLibraryIdentity={repairIdentity(media)}
      workDocumentsCollection={Boolean(work)}
    />;
  };

  const addNote = async (templateId?: string) => {
    if (!canEdit || addingNote) return;
    setAddingNote(true);
    try {
      await createNoteAtPath(rootPath, templateId);
    } finally {
      setAddingNote(false);
    }
  };

  const nextLayout = layout === 'list' ? 'gallery' : 'list';
  const LayoutIcon = layout === 'gallery' ? GridFourIcon : ListIcon;
  const nextLayoutLabel = t(nextLayout === 'gallery' ? 'collection.filesTab.switchToGallery' : 'collection.filesTab.switchToList');

  // Keep the header sticky to the page while the rows own their horizontal scroll.
  // The header's hidden overflow lets it follow the row scroller without widening the page.
  return <div className="min-w-0 pb-2 px-12">
    {actionsHost && <CollectionActionsPortal host={actionsHost}>
      <Tooltip content={nextLayoutLabel}>
        <button
          type="button"
          aria-label={nextLayoutLabel}
          onClick={() => {
            setLayout(nextLayout);
            setGalleryLimit(GALLERY_PAGE_SIZE);
          }}
          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg p-0 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
        >
          <LayoutIcon size={16} weight="bold" aria-hidden="true" />
        </button>
      </Tooltip>
      <DropdownMenu
        className="inline-flex h-7 shrink-0 rounded-lg border border-[var(--info)] bg-[var(--info)] text-sm font-medium text-[var(--info-foreground)]"
        disabled={!canEdit || addingNote}
        onOpenChange={(open) => {
          if (!open) return;
          setCreateViewsExpanded(false);
          void import('@features/memo/public/note-creation-api')
            .then(({ listShellNoteTemplates }) => listShellNoteTemplates())
            .then(setTemplates)
            .catch((error) => logger.warn('loading folder note templates failed', { error }));
        }}
      >
        <button type="button" disabled={!canEdit || addingNote} onClick={() => void addNote()}
          className="inline-flex items-center rounded-l-lg px-2 hover:bg-white/10 disabled:opacity-50">
          {t('collection.addNote')}
        </button>
        <DropdownMenuTrigger
          type="button"
          aria-label={t('collection.filesTab.createMenu')}
          title={t('collection.filesTab.createMenu')}
          className="relative inline-flex w-6 items-center justify-center rounded-r-lg hover:bg-white/10 disabled:opacity-50"
        >
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 my-1 w-px"
            style={{ backgroundColor: 'color-mix(in srgb, currentColor 10%, transparent)' }} />
          <ChevronDown className="size-3.5" aria-hidden="true" />
        </DropdownMenuTrigger>
        <MemoCreateMenu
          disabled={!canEdit || addingNote}
          disabledForMissingNotebook={!canEdit}
          showViewOptions
          templates={templates}
          viewsExpanded={createViewsExpanded}
          onToggleViewsExpanded={() => setCreateViewsExpanded((expanded) => !expanded)}
          onCreateMemo={() => void addNote()}
          onCreateFromTemplate={addNote}
          onOpenDocumentCreate={(kind, viewType) => {
            if (kind === 'table') creation.openNewTableDialog(rootPath, viewType);
            else if (kind === 'media-library') creation.handleCreateMediaLibraryAtPath(rootPath);
            else creation.openNewWorkDocumentsDialog(rootPath);
          }}
        />
      </DropdownMenu>
    </CollectionActionsPortal>}
    {/* 右键菜单包住整块列表区域（表头 + 行）：条目按「文件树 tab」给。 */}
    <CollectionAreaMenu items={areaMenuItems}>
    {/* The list keeps its 48px content inset, while both the sticky header and the
        horizontal viewport extend to the edges of the collection column. */}
    {layout === 'gallery' ? <>
      {sortedItems?.length ? <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] items-start gap-4 pt-2">
        {sortedItems.slice(0, galleryLimit).map(({ item, presentation }) => {
          const isDefaultFolder = item.type === 'folder' && defaultCreateFolderPath !== null
            && samePath(defaultCreateFolderPath, item.fullPath);
          return <CollectionFileGalleryCard
            key={item.id}
            item={item}
            name={presentation.displayName}
            notebookPath={notebookPath}
            onOpen={() => void openItem(item)}
            icon={<TreeRowIcon item={item} notebookPath={notebookPath} notebookId={notebookId}
              presentation={presentation} isDefaultFolder={isDefaultFolder} />}
            menu={renderItemMenu(item, presentation, isDefaultFolder)}
          />;
        })}
      </div> : <div className="py-6 text-center text-sm text-[var(--muted-foreground)]">
        {items === null ? '…' : t(emptyMessageKey)}
      </div>}
      {sortedItems && sortedItems.length > galleryLimit && <button type="button"
        onClick={() => setGalleryLimit((limit) => limit + GALLERY_PAGE_SIZE)}
        className="mt-3 rounded-md px-2 py-1 text-sm text-[var(--muted-foreground)] hover:bg-[var(--hover-bg)]">
        {t('memo.documentList.loadMore')}
      </button>}
    </> : <div className="-mx-12 min-w-0">
    <div ref={headerScrollerRef} className="sticky top-[calc(var(--work-titlebar-h,0px)+var(--collection-tab-bar-h))] z-[1] min-w-0 overflow-hidden px-12">
      <table role="presentation" className="collection-files-table w-full min-w-[37.5rem] table-fixed border-collapse text-sm">
        {renderColumns()}
        <thead className="bg-[var(--document-bg)] text-left text-sm text-[var(--muted-foreground)]">
          <tr>
            {renderHeader('name', 'note', t('collection.filesTab.fileColumn'))}
            {renderHeader('modifiedMs', 'date', t('collection.filesTab.updatedColumn'))}
            {renderHeader('sizeBytes', 'number', t('collection.filesTab.sizeColumn'))}
            <th className="bg-[var(--document-bg)]" aria-hidden="true" />
          </tr>
        </thead>
      </table>
    </div>
    <OverlayScrollbar horizontalScrollbar className="collection-files-tab__scrollbar min-w-0" scrollerClassName="collection-files-tab__scroller min-w-0 px-12" onScroll={syncHeaderScroll}>
      <table className="collection-files-table w-full min-w-[37.5rem] table-fixed border-collapse text-sm">
        {renderColumns()}
        <thead className="sr-only">
          <tr>
            <th scope="col">{t('collection.filesTab.fileColumn')}</th>
            <th scope="col">{t('collection.filesTab.updatedColumn')}</th>
            <th scope="col">{t('collection.filesTab.sizeColumn')}</th>
            <th aria-hidden="true" />
          </tr>
        </thead>
        <tbody ref={bodyRef}>
          {items === null || items.length === 0
            ? <tr><td colSpan={4} className="py-6 text-center text-sm text-[var(--muted-foreground)]">
              {items === null ? '…' : t(emptyMessageKey)}
            </td></tr>
            : <>
              {visibleRows.map(({ index, gap }) => {
              const { item, presentation } = sortedItems![index];
              const updated = updatedLabel(item);
              const isDefaultFolder = item.type === 'folder'
                && defaultCreateFolderPath !== null
                && samePath(defaultCreateFolderPath, item.fullPath);
              const cellClass = `${index < items.length - 1 ? 'border-b ' : ''}border-[var(--border)] p-0 align-middle`;
              return <Fragment key={item.id}>{gap > 0 && <tr aria-hidden="true"><td colSpan={4} style={{ height: gap * rowHeight, padding: 0, border: 0 }} /></tr>}
              <tr data-collection-file-row onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); }} onFocus={() => setFocusedRowId(item.id)} onBlur={() => setFocusedRowId(null)} onClick={(event) => {
                if (event.target instanceof Node && event.currentTarget.contains(event.target)) void openItem(item);
              }} className="group cursor-pointer">
                <td className={cellClass}>
                  <div className="collection-files-table__cell-content">
                    <button data-file-row type="button" onClick={(event) => { event.stopPropagation(); void openItem(item); }}
                      className="flex min-w-0 items-center gap-x-0.5 text-left text-[var(--editor-ui-foreground)] focus-visible:outline focus-visible:outline-[var(--brand)]"
                      title={item.type === 'folder' ? t('collection.openFolder', { name: item.name }) : item.name}>
                      <TreeRowIcon item={item} notebookPath={notebookPath} notebookId={notebookId}
                        presentation={presentation} isDefaultFolder={isDefaultFolder} />
                      <span data-file-name className="min-w-0 flex-1 truncate"
                        style={{ opacity: presentation.isHiddenFolder ? 0.8 : undefined }}>
                        {presentation.displayName}
                      </span>
                      {isDefaultFolder && (
                        <span className="ml-0.5 shrink-0 text-xs text-[var(--muted-foreground)] opacity-50 transition-opacity duration-150 group-hover:opacity-0">
                          {t('memo.fileTree.defaultNoteFolderLabel')}
                        </span>
                      )}
                    </button>
                  </div>
                </td>
                <td className={cellClass}>
                  <div className="collection-files-table__cell-content text-[var(--foreground)]">
                    <span className="truncate tabular-nums" title={updated || undefined}>{updated}</span>
                  </div>
                </td>
                <td className={cellClass}>
                  <div className="collection-files-table__cell-content text-[var(--foreground)]">
                    <span className="truncate tabular-nums">{fileSizeLabel(item)}</span>
                  </div>
                </td>
                <td className={cellClass}>
                  <div className="flex items-center px-2">
                    {renderItemMenu(item, presentation, isDefaultFolder)}
                  </div>
                </td>
              </tr>
              </Fragment>;
              })}
              {trailingRows > 0 && <tr aria-hidden="true"><td colSpan={4} style={{ height: trailingRows * rowHeight, padding: 0, border: 0 }} /></tr>}
            </>}
        </tbody>
      </table>
    </OverlayScrollbar>
    </div>}
    {folderDraft !== null && (
    <div className="flex min-w-0 items-center gap-x-1.5">
      <span className="flex h-[18px] w-[18px] shrink-0 items-center justify-center text-[var(--muted-foreground)]"
        dangerouslySetInnerHTML={{ __html: folderIcon }} />
      <input
        ref={draftInputRef}
        autoFocus
        value={folderDraft}
        placeholder={t('memo.fileTree.newFolder')}
        aria-label={t('memo.fileTree.newFolder')}
        onChange={(event) => setFolderDraft(event.target.value)}
        onBlur={() => void submitFolderDraft()}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void submitFolderDraft();
          // 取消 = 关掉这一行，不落盘（失焦提交因此也要先看草稿是否还在）。
          if (event.key === 'Escape') setFolderDraft(null);
        }}
        className="h-6 min-w-0 flex-1 border-0 bg-transparent px-0 text-sm text-[var(--foreground)] outline-none"
      />
    </div>
    )}
    </CollectionAreaMenu>
    {creation.creationDialog}
  </div>;
}
