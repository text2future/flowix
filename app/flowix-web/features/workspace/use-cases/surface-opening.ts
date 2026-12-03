import { getColumnSessionId } from '../store/workspace-session-store';
import { reserveSessionNavigationIntent, isSessionNavigationIntentCurrent, releaseSessionNavigationIntent, type SessionNavigationIntent } from '../store/session-navigation-intent';
import { createLogger } from '@/lib/logger';
import { canOpenBrowserTargetInMainColumn, useBrowserColumnStore } from '../store/browser-column-store';
import type { BrowserViewTarget } from '../model/browser-column-session';
import type {
  WorkspaceSurfaceOpenRequest,
  MainWorkspaceOpenResult, BrowserWorkspaceOpenResult, WorkspaceContentLocation, WorkspaceSurfaceOpenResult,
} from '../model/surface-opening';
import type { OpenableWorkspaceSurfaceTarget, CollectionReferenceSurfaceTarget } from '../model/surface-target';
export type * from '../model/surface-opening';
export type { WorkspaceSurfaceOpenTarget, CollectionReferenceSurfaceTarget } from '../model/surface-target';
import { contentIdentityKey } from '../model/surface-identity';
import type { ContentIdentity } from '../model/surface-identity';
import { useMainColumnStore } from '../store/main-column-store';
import type { WorkspaceColumnId, WorkspaceSurfaceKind } from '../surface-registry';
import { workspaceColumnIndexOf } from '../surface-registry';
import { collections, notebooks } from '@platform/tauri/client';
import { ensureCollectionDisplay, findCollectionDisplayPath } from '@/lib/collection-display-registry';
import {
  resolveWorkspaceFileSurfaceKind,
  workspaceFileSurfaceKind,
  workspaceSurfaceSupportsColumn,
} from '../surface-registry';
import {
  createFileBrowserTarget,
  openBrowserColumnTarget,
} from './browser-column-navigation';
import {
  openCollectionTarget,
  openFolderCollectionChooserTarget,
  openExternalTarget,
  openMediaLibraryTarget,
  openMediaTarget,
  openPluginWorkbench,
  openContentleTarget,
  openWebTarget,
  prepareActiveMainColumnDocumentLeave,
  openMainFileBrowserTarget,
} from './workspace-navigation';
import { selectAndOpenAgentConversation } from './agent-conversation-navigation';
import { mainColumnTargetIdentity, findWorkspaceContentForNavigation } from './workspace-content-activation';
import { sessionTargetIdentity } from '../model/session-target-key';
import { flushBrowserViewBeforeOpeningWork } from './prepare-browser-document-for-work';
import { NavigationCancelledError } from '@/lib/navigation-cancelled-error';
import { markDocumentOpenJourney } from '@/lib/document-open-perf';

const navigationLogger = createLogger('workspace-navigation');
let navigationSequence = 0;

function fileKind(path: string): WorkspaceSurfaceKind {
  return workspaceFileSurfaceKind(resolveWorkspaceFileSurfaceKind(path));
}

function mainTargetSurfaceKind(target: OpenableWorkspaceSurfaceTarget): WorkspaceSurfaceKind {
  switch (target.kind) {
    case 'file-browser': return browserTargetSurfaceKind(target);
    case 'folder-collection': return 'collection';
    case 'external': return fileKind(target.path);
    case 'table': return 'file-table';
    case 'media-library': return 'file-media-library';
    case 'collection': return target.collectionType === 'table' ? 'file-table'
      : target.collectionType === 'media_library' ? 'file-media-library' : 'file-work-documents';
    case 'collection-reference': return target.collectionKind === 'media_library' ? 'file-media-library'
      : target.collectionKind === 'work_documents' ? 'file-work-documents' : 'file-table';
    case 'media': return 'media';
    case 'agent-conversation': return 'agent-conversation';
    case 'web': return 'web';
    case 'plugin-workbench': return 'plugin-workbench';
  }
}

function mainTargetIdentity(target: OpenableWorkspaceSurfaceTarget): ContentIdentity | null {
  switch (target.kind) {
    case 'file-browser': return sessionTargetIdentity(target);
    case 'folder-collection': return { kind: 'folder-collection', notebookId: target.notebookId, folderPath: target.folderPath, viewMode: target.viewMode };
    case 'external': return { kind: 'external', path: target.path };
    case 'table': case 'media-library': return { kind: 'external', path: target.filePath };
    case 'collection': return { kind: 'collection', notebookId: target.notebookId, collectionId: target.collectionId, viewId: target.viewId };
    case 'collection-reference': return { kind: 'collection', notebookId: target.notebookId, collectionId: target.collectionId, viewId: target.viewId ?? null };
    case 'media': return { kind: 'media', path: target.filePath };
    case 'agent-conversation': return { kind: 'agent-conversation', instanceId: target.instanceId };
    case 'web': return { kind: 'web', url: target.url };
    case 'plugin-workbench': return null;
  }
}

function browserTargetSurfaceKind(target: BrowserViewTarget): WorkspaceSurfaceKind {
  switch (target.kind) {
    case 'plugin-workbench': return 'plugin-workbench';
    case 'folder-collection': return 'collection';
    case 'media': return 'media';
    case 'web': return 'web';
    case 'agent-conversation': return 'agent-conversation';
    case 'file-browser':
      if (!target.activeFilePath) return 'file-browser';
      if (target.collectionType === 'table' || /\.table\.ya?ml$/i.test(target.activeFilePath)) return 'file-table';
      if (target.collectionType === 'media_library' || /\.lib\.ya?ml$/i.test(target.activeFilePath)) return 'file-media-library';
      if (target.collectionType === 'work_documents' || /\.workdocs\.ya?ml$/i.test(target.activeFilePath)) return 'file-work-documents';
      if (/\.index\.yaml$/i.test(target.activeFilePath)) return 'file-browser';
      return fileKind(target.activeFilePath);
  }
}

export function browserTargetFromOpenTarget(
  target: Exclude<OpenableWorkspaceSurfaceTarget, CollectionReferenceSurfaceTarget>,
  notebookId?: string | null,
): BrowserViewTarget {
  switch (target.kind) {
    case 'plugin-workbench': return target;
    case 'folder-collection':
      return target;
    case 'file-browser':
      return target;
    case 'external':
      return {
        ...createFileBrowserTarget(target.path, target.scopePath),
        ...target.fileBrowser,
        ...(notebookId !== undefined ? { notebookId } : {}),
      };
    case 'table':
      return { ...createFileBrowserTarget(target.filePath, target.notebookPath), notebookId: target.notebookId };
    case 'media-library':
      return {
        ...createFileBrowserTarget(target.filePath, target.notebookPath),
        notebookId: target.notebookId,
        collectionType: 'media_library',
      };
    case 'collection':
      return {
        ...createFileBrowserTarget(target.filePath, target.notebookPath),
        notebookId: target.notebookId,
        collectionDisplay: target,
        collectionType: target.collectionType,
      };
    case 'media':
      return {
        kind: 'media',
        filePath: target.filePath,
        notebookId: target.notebookId,
        notebookPath: target.notebookPath,
        resourceKind: target.resourceKind,
      };
    case 'agent-conversation':
      return { kind: 'agent-conversation', instanceId: target.instanceId };
    case 'web':
      return { kind: 'web', url: target.url };
  }
}

async function openCollectionReferenceInBrowser(
  target: CollectionReferenceSurfaceTarget,
  options?: import('../model/surface-opening').WorkspaceOpenNavigationOptions,
  isCurrent?: () => boolean,
): Promise<BrowserWorkspaceOpenResult> {
  const notebook = (await notebooks.getAll()).find((candidate) => candidate.id === target.notebookId);
  if (!notebook) throw new Error('集合所属笔记本不存在');
  const descriptor = ensureCollectionDisplay({
    notebookId: target.notebookId,
    collectionId: target.collectionId,
    viewId: target.viewId ?? null,
  }, target.displayId);
  const root = notebook.path.replace(/[\\/]+$/, '');
  let path = target.filePath || (target.relativePathHint ? `${root}/${target.relativePathHint}` : null)
    || findCollectionDisplayPath(descriptor.displayId);
  let collectionType = target.collectionKind;
  try {
    const collection = await collections.resolve(target.notebookId, target.collectionId);
    path = `${root}/${collection.relativePath}`;
    collectionType = collection.collectionType;
  } catch (error) {
    if (!path) throw error;
  }
  if (!path) throw new Error('集合文件路径已丢失，请从文件树重新打开此文件');
  return openBrowserTarget({
    ...createFileBrowserTarget(path, notebook.path, notebook.path),
    notebookId: target.notebookId,
    collectionDisplay: descriptor,
    collectionType,
  }, options, isCurrent);
}

function activeWorkLocation(): Extract<WorkspaceContentLocation, { host: 'column-1' }> {
  return { host: 'column-1', state: 'active' };
}

function assertHostSupport(kind: WorkspaceSurfaceKind, host: WorkspaceColumnId): void {
  if (!workspaceSurfaceSupportsColumn(kind, workspaceColumnIndexOf(host))) {
    throw new Error(`Surface '${kind}' is not supported in '${host}'`);
  }
}

async function openBrowserTarget(
  target: BrowserViewTarget,
  options?: import('../model/surface-opening').WorkspaceOpenNavigationOptions,
  isCurrent?: () => boolean,
): Promise<BrowserWorkspaceOpenResult> {
  assertHostSupport(browserTargetSurfaceKind(target), 'column-2');
  if (target.kind !== 'agent-conversation') {
    const requestedIdentity = sessionTargetIdentity(target);
    const activeWorkIdentity = mainColumnTargetIdentity(useMainColumnStore.getState().navigation.target);
    if (requestedIdentity && activeWorkIdentity
      && contentIdentityKey(activeWorkIdentity) === contentIdentityKey(requestedIdentity)) {
      await prepareActiveMainColumnDocumentLeave();
    }
  }
  if (isCurrent && !isCurrent()) return { status: 'cancelled', host: 'column-2', reason: 'navigation-cancelled' };
  const result = isCurrent
    ? await openBrowserColumnTarget(target, options, isCurrent)
    : await openBrowserColumnTarget(target, options);
  return result
    ? { status: result.alreadyOpen ? 'activated' : 'opened', host: 'column-2', location: { host: 'column-2', surfaceId: result.surfaceId } }
    : { status: 'cancelled', host: 'column-2', reason: 'navigation-cancelled' };
}

/** Route a shared surface target through the selected column adapter. */
export async function openWorkspaceSurface(
  request: WorkspaceSurfaceOpenRequest,
): Promise<WorkspaceSurfaceOpenResult> {
  return openPreparedWorkspaceSurface(request);
}

/** Resolve a local target under the same navigation intent as its eventual open. */
export async function openPreparedWorkspaceSurface(
  request: WorkspaceSurfaceOpenRequest,
  prepare?: (isCurrent: () => boolean) => Promise<Pick<WorkspaceSurfaceOpenRequest, 'target' | 'options'>>,
): Promise<WorkspaceSurfaceOpenResult> {
  const navigationId = ++navigationSequence;
  const intent = reserveSessionNavigationIntent(getColumnSessionId(request.host), request.options?.navigationEntryId);
  const context = { navigationId, source: request.source ?? 'unspecified', requestedHost: request.host, targetKind: request.target.kind };
  navigationLogger.debug('Navigation requested', context);
  try {
    if (prepare) {
      const resolved = await prepare(() => !intent || isSessionNavigationIntentCurrent(intent));
      if (intent && !isSessionNavigationIntentCurrent(intent)) {
        return { status: 'cancelled', host: request.host, reason: 'navigation-cancelled' };
      }
      request = { ...request, ...resolved };
    }
    const result = await performWorkspaceSurfaceOpen(request, navigationId, intent);
    navigationLogger.debug('Navigation finished', {
      ...context, actualHost: result.host, status: result.status,
      ...(result.status === 'cancelled' ? { reason: result.reason } : {}),
    });
    return result;
  } catch (error) {
    if (error instanceof NavigationCancelledError) {
      navigationLogger.debug('Navigation cancelled', { ...context, reason: 'navigation-cancelled' });
      return { status: 'cancelled', host: request.host, reason: 'navigation-cancelled' };
    }
    // Avoid logging document paths, URLs, content, or backend error messages.
    navigationLogger.debug('Navigation failed', context);
    throw error;
  } finally {
    if (intent) releaseSessionNavigationIntent(intent);
  }
}

async function performWorkspaceSurfaceOpen(
  request: WorkspaceSurfaceOpenRequest,
  navigationId: number,
  intent: SessionNavigationIntent | undefined,
): Promise<BrowserWorkspaceOpenResult | MainWorkspaceOpenResult> {
  if (request.host === 'column-2') {
    const isCurrent = () => !intent || isSessionNavigationIntentCurrent(intent);
    const target = request.target;
    if (target.kind === 'collection-reference') {
      assertHostSupport(target.collectionKind === 'media_library' ? 'file-media-library'
        : target.collectionKind === 'work_documents' ? 'file-work-documents' : 'file-table', 'column-2');
      return openCollectionReferenceInBrowser(target, request.options, isCurrent);
    }
    const resolvedTarget = browserTargetFromOpenTarget(target, request.options?.notebookId);
    return openBrowserTarget(resolvedTarget, request.options, isCurrent);
  }

  const mainRequestId = intent?.requestId;
  const mainIntentCurrent = () => intent && getColumnSessionId('column-1') === intent.sessionId
    && isSessionNavigationIntentCurrent(intent);
  const cancelMainOpen = (reason: 'superseded' | 'save-refused' | 'target-not-active'): MainWorkspaceOpenResult => {
    navigationLogger.debug('Main-column navigation cancelled', {
      navigationId, source: request.source ?? 'unspecified', requestedHost: request.host,
      targetKind: request.target.kind, reason,
    });
    return { status: 'cancelled', host: 'column-1', reason: 'navigation-cancelled' };
  };
  const target = request.target;
  const kind = mainTargetSurfaceKind(target);
  assertHostSupport(kind, 'column-1');
  const options = request.options;
  const identity = mainTargetIdentity(target);
  const previousLocation = identity ? findWorkspaceContentForNavigation(identity, 'column-1') : null;
  if (target.kind !== 'external' && !(previousLocation?.host === 'column-1' && previousLocation.state === 'active') && identity
    && identity.kind !== 'media' && identity.kind !== 'web' && identity.kind !== 'agent-conversation') {
    if (!await flushBrowserViewBeforeOpeningWork(identity)) {
      return cancelMainOpen('save-refused');
    }
  }
  if (!mainIntentCurrent()) return cancelMainOpen('superseded');
  const previousWorkTarget = useMainColumnStore.getState().navigation.target;
  const pluginWasOpen = target.kind === 'plugin-workbench'
    && previousWorkTarget.kind === 'plugin-workbench'
    && previousWorkTarget.plugin.manifest.id === target.plugin.manifest.id;
  const finishMainOpen = (): MainWorkspaceOpenResult => {
    const navigationTarget = useMainColumnStore.getState().navigation.target;
    const pluginMatches = target.kind === 'plugin-workbench'
      && navigationTarget.kind === 'plugin-workbench'
      && navigationTarget.plugin.manifest.id === target.plugin.manifest.id;
    const location = identity
      ? findWorkspaceContentForNavigation(identity, 'column-1')
      : pluginMatches ? activeWorkLocation() : null;
    if (!location || location.host !== 'column-1' || location.state === 'pending') {
      return cancelMainOpen('target-not-active');
    }
    return { status: previousLocation || pluginWasOpen ? 'activated' : 'opened', host: 'column-1', location };
  };
  switch (target.kind) {
    case 'file-browser':
      await openMainFileBrowserTarget(target, options?.history ?? 'push', mainRequestId);
      return finishMainOpen();
    case 'folder-collection':
      await openFolderCollectionChooserTarget(target, mainRequestId, options?.history ?? 'push');
      return finishMainOpen();
    case 'external': {
      if (!await flushBrowserViewBeforeOpeningWork({ kind: 'external', path: target.path })) {
        return cancelMainOpen('save-refused');
      }
      markDocumentOpenJourney(target.path, 'journey:browser-flush-done');
      // A later click can finish its save barrier before this request does.
      // Do not let the older request begin a new lower-level transaction.
      if (!mainIntentCurrent()) return cancelMainOpen('superseded');
      await openExternalTarget(target.path, {
        restoreRequestId: mainRequestId,
        browserDocumentPrepared: true,
        scopePath: target.scopePath,
        fileBrowser: target.fileBrowser,
        history: options?.history,
        notebookId: options?.notebookId,
        markdownLocation: options?.markdownLocation,
        initialFocus: options?.initialFocus,
        initialPage: options?.initialPage,
        treeReveal: target.treeReveal,
        destination: 'column-1',
      });
      return finishMainOpen();
    }
    case 'table':
      await openContentleTarget(target.filePath, target.notebookPath, target.notebookId, { history: options?.history, destination: 'column-1', restoreRequestId: mainRequestId });
      return finishMainOpen();
    case 'media-library':
      await openMediaLibraryTarget(target.filePath, target.notebookPath, target.notebookId, { history: options?.history, destination: 'column-1', restoreRequestId: mainRequestId });
      return finishMainOpen();
    case 'collection':
      await openCollectionTarget(target, { history: options?.history, destination: 'column-1', restoreRequestId: mainRequestId, refresh: options?.refresh });
      return finishMainOpen();
    case 'collection-reference':
      await openCollectionTarget(target, { history: options?.history, destination: 'column-1', restoreRequestId: mainRequestId, refresh: options?.refresh });
      return finishMainOpen();
    case 'media':
      await openMediaTarget({ ...target, history: options?.history, destination: 'column-1', restoreRequestId: mainRequestId });
      return finishMainOpen();
    case 'agent-conversation': {
      await selectAndOpenAgentConversation(target.instanceId, {
        history: options?.history,
        destination: 'column-1',
        restoreRequestId: mainRequestId,
        ...(target.blankIfMissing ? { blankIfMissing: true as const } : {}),
      });
      return finishMainOpen();
    }
    case 'web':
      await openWebTarget(target.url, { history: options?.history, destination: 'column-1' });
      return finishMainOpen();
    case 'plugin-workbench':
      await openPluginWorkbench(target.plugin, options?.history ?? 'push');
      return finishMainOpen();
  }
}

/** Open the browser column's current content as an additional main-column view. */
export async function openBrowserContentInMainColumn(
  surfaceId: string,
): Promise<WorkspaceSurfaceOpenResult> {
  const entry = (useBrowserColumnStore.getState().current?.id === surfaceId ? useBrowserColumnStore.getState().current : null);
  if (!entry || !canOpenBrowserTargetInMainColumn(entry.target)) {
    return { status: 'cancelled', host: 'column-1', reason: 'navigation-cancelled' };
  }
  return openWorkspaceSurface({ host: 'column-1', target: entry.target });
}

export type { WorkspaceColumnId };
