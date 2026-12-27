import { collectionFileKind } from '@/lib/collection-file-kind';
import { createNotebookNavigationScope } from './notebook-navigation-scope';
import { getSessionId } from '../store/workspace-session-store';
import { navigateWorkspaceSession } from './session-navigation';
import type { BrowserColumnNavigationResult } from '../model/surface-opening';
import { collections, externalDocuments, notebooks } from '@platform/tauri/client';
import { collectionNotebookId } from '@features/collection/public/collection-file-api';
import { parseCollectionDocumentV2, type CollectionType } from '@features/collection/public/model-api';
import { inspectCollectionRecoveryType } from '@features/collection/public/recovery-api';
import { ensureCollectionDisplay, bindCollectionDisplayPath } from '@/lib/collection-display-registry';
import { ensureFileDisplayIdentity } from '@/lib/file-display-registry';
import { captureFileBrowserContext, resolveFileBrowserContext, retargetFileBrowser } from './file-browser-context';
import type { FileBrowserTarget } from '../store/file-browser-target';
import { canonicalDirectoryPath, canonicalPath } from '@/lib/path';
import { displayTitleFromFilename } from '@/lib/utils';
import { getTodoDocumentTitle } from '@shared/lib/todo-document';
import { canonicalUrl, contentIdentityKey } from '@features/workspace/store/workspace-content-identity';
import {
  useBrowserColumnStore,
  type BrowserViewTarget,
} from '@features/workspace/store/browser-column-store';
import type { SessionSurfaceTarget } from '../model/session-target';
import { sessionTargetIdentity } from '@features/workspace/model/session-target-key';
import {
  findWorkspaceContentLocations,
  mainColumnTargetIdentity,
} from './workspace-content-activation';
import {
  enqueueBrowserColumnNavigation,
} from './browser-column-coordinator';
import {
  prepareActiveMainColumnDocumentLeave,
} from './workspace-navigation';
import { useMainColumnStore } from '@features/workspace/store/main-column-store';

export type BrowserColumnOpenResult = NonNullable<BrowserColumnNavigationResult>;

/** Allocate file identity before publishing a target that a surface resolver will read. */
function ensureBrowserTargetFileIdentity(target: BrowserViewTarget): void {
  if (target.kind === 'media') {
    ensureFileDisplayIdentity(target.filePath);
  } else if (target.kind === 'file-browser' && target.activeFilePath && !target.collectionDisplay) {
    ensureFileDisplayIdentity(target.activeFilePath);
  }
}

export function targetContentTitle(target: BrowserViewTarget): string {
  const filenameFromPath = (path: string) => path.split(/[\\/]/).pop() ?? path;

  switch (target.kind) {
    case 'plugin-workbench': return target.plugin.manifest.name;
    case 'folder-collection':
      return target.folderName || target.folderPath.split(/[\\/]/).filter(Boolean).pop() || '文件夹集合';
    case 'media':
      return filenameFromPath(target.filePath);
    case 'file-browser': {
      const path = target.activeFilePath ?? target.folderPath ?? '';
      return getTodoDocumentTitle(path) ?? (displayTitleFromFilename(filenameFromPath(path)) || '文件');
    }
    case 'web':
      try {
        return new URL(target.url).hostname || target.url;
      } catch {
        return target.url;
      }
    case 'agent-conversation':
      return 'Agent 会话';
  }
}

export function targetContentIcon(target: BrowserViewTarget): string | null {
  if (target.kind !== 'web') return null;
  try {
    const parsed = new URL(target.url);
    return `${parsed.origin}/favicon.ico`;
  } catch {
    return null;
  }
}

export function openBrowserColumnTarget(target: BrowserViewTarget, options?: import('../model/surface-opening').WorkspaceOpenNavigationOptions, isCurrent?: () => boolean): Promise<BrowserColumnNavigationResult> {
  return enqueueBrowserColumnNavigation(async () => {
    if (isCurrent && !isCurrent()) return null;
    target = await prepareCollectionBrowserTarget(target);
    const scope = createNotebookNavigationScope(() => getSessionId(0) === 'column-2', 'column-2');
    try {
      if (getSessionId(0) === 'column-2' && 'notebookId' in target && target.notebookId) {
        await scope.switchTo(target.notebookId, 0);
      }
      if (isCurrent && !isCurrent()) {
        await scope.rollback(0);
        return null;
      }
      const identity = sessionTargetIdentity(target);
      const alreadyOpen = !!identity && !!findWorkspaceContentLocations(identity).browserColumn;
      ensureBrowserTargetFileIdentity(target);
      const replay = options?.historyReplay;
      const id = replay?.entryId ?? `browser:${crypto.randomUUID()}`;
      const surfaceId = useBrowserColumnStore.getState().openContent({
        id,
        title: targetContentTitle(target),
        icon: targetContentIcon(target),
        target,
      }, options);
      if (replay && surfaceId !== replay.entryId) {
        await scope.rollback(0);
        return null;
      }
      return { host: 'column-2', surfaceId, alreadyOpen };
    } catch (error) {
      await scope.rollback(0);
      throw error;
    }
  });
}

export function createFileBrowserTarget(activeFilePath: string | null, scopePath: string | null = null, folderPath: string | null = null): FileBrowserTarget {
  return { kind: 'file-browser', activeFilePath, ...captureFileBrowserContext(activeFilePath, scopePath, folderPath) };
}

/** All file changes in the current surface share the save-before-switch barrier. */
export function selectBrowserColumnFile(surfaceId: string, filePath: string | null, folderPath?: string): Promise<boolean | null> {
  // Validate the event's owner when it is received. Two clicks from the same
  // mounted tree may queue before the first navigation retires that surface.
  const entry = useBrowserColumnStore.getState().current;
  if (entry?.id !== surfaceId || entry.target.kind !== 'file-browser') return Promise.resolve(false);
  const target = retargetFileBrowser(entry.target, filePath, folderPath);
  return enqueueBrowserColumnNavigation(async () => {
    const prepared = await prepareCollectionBrowserTarget(target);
    ensureBrowserTargetFileIdentity(prepared);
    useBrowserColumnStore.getState().openContent({ ...entry, target: prepared, title: targetContentTitle(prepared) });
    return true;
  });
}

/** History movement crosses exactly the same save and target-resolution barrier as opens. */
export function navigateBrowserColumnHistory(direction: 'back' | 'forward'): Promise<boolean | null> {
  return navigateWorkspaceSession('column-2', direction);
}

export function openBrowserColumnMarkdown(filePath: string): Promise<BrowserColumnOpenResult | null> {
  return openBrowserColumnTarget(createFileBrowserTarget(filePath));
}

export function openBrowserColumnNotebookNote(
  filePath: string,
  notebookId: string,
  notebookPath: string,
): Promise<BrowserColumnOpenResult | null> {
  return openBrowserColumnTarget({
    ...createFileBrowserTarget(filePath, notebookPath),
    notebookId,
  });
}

export function openBrowserColumnText(
  filePath: string,
  scopePath: string | null,
): Promise<BrowserColumnOpenResult | null> {
  return openBrowserColumnTarget(createFileBrowserTarget(filePath, scopePath));
}

export function openBrowserColumnFileBrowser(
  folderPath: string,
  activeFilePath: string | null = null,
): Promise<BrowserColumnOpenResult | null> {
  return openBrowserColumnTarget(createFileBrowserTarget(activeFilePath, folderPath, folderPath));
}

export function openBrowserColumnWebpage(url: string): Promise<BrowserColumnOpenResult | null> {
  const normalized = canonicalUrl(url);
  if (!normalized) return Promise.reject(new Error(`Unsupported webpage URL: ${url}`));
  return openBrowserColumnTarget({ kind: 'web', url: normalized });
}

/** Open the currently displayed main-column target in the right browser column. */
export function openSessionTargetInBrowserColumn(
  target: SessionSurfaceTarget,
): Promise<BrowserColumnOpenResult | null> {
  const browserTarget: BrowserViewTarget | null = (() => {
  switch (target.kind) {
    case 'folder-collection': return { kind: 'folder-collection', notebookId: target.notebookId,
      notebookPath: target.notebookPath, folderPath: target.folderPath, folderName: target.folderName, viewMode: target.viewMode };
      case 'media':
        return {
          kind: 'media',
          filePath: target.filePath,
          notebookId: target.notebookId ?? '',
          notebookPath: target.notebookPath ?? '',
          resourceKind: target.resourceKind,
        };
      case 'table':
      case 'media-library':
        return { ...createFileBrowserTarget(target.filePath, target.notebookPath), notebookId: target.notebookId };
      case 'collection':
        return { ...createFileBrowserTarget(target.filePath, target.notebookPath), notebookId: target.notebookId, collectionDisplay: target, collectionType: target.collectionType };
      case 'external':
        return { ...createFileBrowserTarget(target.path, target.scopePath), ...target.fileBrowser };
      case 'agent-conversation':
        return { kind: 'agent-conversation', instanceId: target.instanceId };
      case 'web':
        return { kind: 'web', url: target.url };
      default:
        return null;
    }
  })();

  if (!browserTarget) return Promise.resolve(null);

  return enqueueBrowserColumnNavigation(async () => {
    const isStillCurrentTarget = () => {
      const identity = mainColumnTargetIdentity(target);
      const currentIdentity = mainColumnTargetIdentity(useMainColumnStore.getState().navigation.target);
      return !!identity && !!currentIdentity
        && contentIdentityKey(identity) === contentIdentityKey(currentIdentity);
    };
    if (!isStillCurrentTarget()) {
      return null;
    }

    // This legacy transfer opens the current main-column content as a second view.
    if (target.kind !== 'agent-conversation') await prepareActiveMainColumnDocumentLeave();
    if (!isStillCurrentTarget()) return null;

    const preparedTarget = await prepareCollectionBrowserTarget(browserTarget);
    if (!isStillCurrentTarget()) return null;

    ensureBrowserTargetFileIdentity(preparedTarget);
    const id = `browser:${crypto.randomUUID()}`;
    const preparedIdentity = sessionTargetIdentity(preparedTarget);
    const existingContent = preparedIdentity
      ? findWorkspaceContentLocations(preparedIdentity).browserColumn : null;
    const surfaceId = useBrowserColumnStore.getState().openContent({
      id,
      title: targetContentTitle(preparedTarget),
      icon: targetContentIcon(preparedTarget),
      target: preparedTarget,
    });
    return { host: 'column-2', surfaceId, alreadyOpen: !!existingContent };
  });
}

/** Remove path-owned content and history after their document buffers were flushed. */
export function removeBrowserColumnContentByPath(path: string): string[] {
  return useBrowserColumnStore.getState().removeContentByFilePath(path);
}

/** Resolve identity before a browser surface can mount. */
export async function prepareCollectionBrowserTarget(target: BrowserViewTarget): Promise<BrowserViewTarget> {
  if (target.kind === 'file-browser') {
    target = { ...target, ...resolveFileBrowserContext(target.activeFilePath, target) };
  }
  if (target.kind !== 'file-browser') return target;
  if (!target.activeFilePath || (!target.collectionDisplay && !target.collectionType && !collectionFileKind(target.activeFilePath))) {
    return { ...target, collectionType: undefined, collectionUnavailableReason: undefined };
  }
  const registered = (await notebooks.getAll()).find((notebook) => target.notebookId ? notebook.id === target.notebookId : canonicalPath(target.activeFilePath!).startsWith(`${canonicalDirectoryPath(notebook.path)}/`));
  const root = registered ? canonicalDirectoryPath(registered.path) : null;
  if (!root) throw new Error('集合需要笔记本上下文');
  const notebookId = await collectionNotebookId(root, target.notebookId);
  let envelope: ReturnType<typeof parseCollectionDocumentV2> | null = null;
  if (!target.collectionDisplay) {
    const source = await externalDocuments.read(target.activeFilePath, root);
    try { envelope = parseCollectionDocumentV2(source); }
    catch {
      return { ...target, notebookId, scopePath: root, collectionType: inspectCollectionRecoveryType(source, target.activeFilePath), collectionUnavailableReason: '集合文件格式无效' };
    }
  }
  const collectionId = target.collectionDisplay?.collectionId ?? envelope!.collection.id;
  let item: Awaited<ReturnType<typeof collections.resolve>>;
  try { item = await collections.resolve(notebookId, collectionId); }
  catch {
    return { ...target, notebookId, scopePath: root, collectionType: target.collectionType ?? (envelope?.collection.type as CollectionType | undefined) ?? 'table', collectionUnavailableReason: '集合不存在或暂时无法读取' };
  }
  if (item.identityConflict) throw new Error('集合身份冲突或格式暂不可用');
  if (item.parseState !== 'valid') return { ...target, notebookId, scopePath: root, collectionType: item.collectionType, collectionUnavailableReason: '集合文件格式无效' };
  const display = ensureCollectionDisplay({ notebookId, collectionId, viewId: target.collectionDisplay?.viewId ?? null }, target.collectionDisplay?.displayId);
  const path = `${root.replace(/\/$/, '')}/${item.relativePath}`;
  bindCollectionDisplayPath(display.displayId, path, item.indexSequence);
  return { ...target, notebookId, scopePath: root, activeFilePath: path, collectionDisplay: display, collectionType: item.collectionType, collectionUnavailableReason: undefined };
}
