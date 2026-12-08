import type { RuntimeConfig } from '@/types/agent';
import { openUrl } from '@platform/tauri/opener';
import { canonicalPath } from '@/lib/path';
import { toast } from '@/lib/toast';
import { translate } from '@/lib/i18n';
import { getCurrentAppLanguage } from '@features/preferences/public/runtime-api';
import { externalFileViewKind } from '@features/editor/public/code-file';
import { openNoteByDeepLink } from '@features/memo/public/note-navigation-api';
import { createFileBrowserTarget } from '@features/workspace/public/browser-column-api';
import { openSurfaceAtPosition } from '@features/workspace/public/open-surface-api';
import { columnAtIndex } from '@features/workspace/public/session-api';
import { openPreparedSurfaceInColumn } from '@features/workspace/public/session-opening-api';
import { prepareLocalLinkNavigation } from '@features/editor/public/link-navigation-api';
import { NavigationCancelledError } from '@/lib/navigation-cancelled-error';
import {
  cancelAgentLocationRequest,
  publishAgentLocationRequest,
} from '@features/document/use-cases/agent-location-navigation';
import { locationViewId } from '@features/document/public/heading-navigation-api';
import {
  DEFAULT_LOCAL_ORIGINS,
  parseAgentLink,
  type AgentLinkParseResult,
  type AgentLinkTarget,
  type ParseContext,
} from './agent-link-parser';

export {
  parseAgentLink,
  type AgentLinkErrorCode,
  type AgentLinkParseResult,
  type AgentLinkTarget,
  type ParseContext,
  type SourceLocation,
} from './agent-link-parser';

type ComparablePath = {
  value: string;
  flavor: 'posix' | 'windows' | 'relative';
};

let nextLocalNavigationId = 0;
const latestLocalNavigationByPath = new Map<string, number>();

function localNavigationKey(path: string): string {
  const canonical = canonicalPath(path);
  return /^[a-z]:\//i.test(canonical) || canonical.startsWith('//') ? canonical.toLowerCase() : canonical;
}

/** Lexically normalize a user-visible path without requiring filesystem I/O. */
function comparablePath(value: string): ComparablePath {
  const slashed = value.replace(/\\/g, '/');
  const isUnc = slashed.startsWith('//');
  const drive = /^([a-z]):(?:\/|$)/i.exec(slashed)?.[1];
  const isPosix = !isUnc && slashed.startsWith('/');
  const flavor = isUnc || drive ? 'windows' : isPosix ? 'posix' : 'relative';
  const body = isUnc ? slashed.slice(2) : drive ? slashed.slice(2).replace(/^\/+/, '') : isPosix ? slashed.slice(1) : slashed;
  const parts: string[] = [];
  const floor = isUnc ? 2 : 0;
  for (const part of body.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (parts.length > floor && parts[parts.length - 1] !== '..') parts.pop();
      else if (flavor === 'relative') parts.push(part);
      continue;
    }
    parts.push(part);
  }
  const prefix = isUnc ? '//' : drive ? `${drive.toUpperCase()}:/` : isPosix ? '/' : '';
  const normalized = `${prefix}${parts.join('/')}` || (isPosix ? '/' : drive ? `${drive.toUpperCase()}:/` : isUnc ? '//' : '.');
  return { value: normalized, flavor };
}

function pathContains(root: ComparablePath, target: ComparablePath): boolean {
  if (root.flavor !== target.flavor || root.flavor === 'relative') return false;
  const fold = (path: string) => root.flavor === 'windows' ? path.toLowerCase() : path;
  const rootValue = fold(root.value);
  const targetValue = fold(target.value);
  if (targetValue === rootValue) return true;
  return targetValue.startsWith(rootValue.endsWith('/') ? rootValue : `${rootValue}/`);
}

/** Return the narrowest captured workspace root containing a local file. */
export function agentFileScopePath(filePath: string, workspacePaths: readonly string[]): string | null {
  const target = comparablePath(filePath);
  return workspacePaths
    .filter((path) => typeof path === 'string' && path.trim())
    .map((path) => ({ original: path.trim(), comparable: comparablePath(path.trim()) }))
    .filter(({ comparable }) => pathContains(comparable, target))
    .sort((left, right) => right.comparable.value.length - left.comparable.value.length)[0]?.original ?? null;
}

export function agentFileScopePaths(runtimeConfig: RuntimeConfig | null | undefined): string[] {
  const snapshotPaths = runtimeConfig?.workspaceState?.desired.workspacePaths
    ?? runtimeConfig?.workspaceSnapshot?.workspacePaths ?? [];
  const legacyPaths = [runtimeConfig?.cwd, runtimeConfig?.files?.workspace,
    ...(runtimeConfig?.files?.folders ?? []), ...(runtimeConfig?.files?.notebooks ?? [])]
    .filter((path): path is string => typeof path === 'string');
  return [...snapshotPaths, ...legacyPaths];
}

export function agentFileScopePathForRuntime(filePath: string, runtimeConfig: RuntimeConfig | null | undefined): string | null {
  return agentFileScopePath(filePath, agentFileScopePaths(runtimeConfig));
}

function currentPlatform(): ParseContext['platform'] {
  if (typeof navigator === 'undefined') return undefined;
  const value = `${navigator.platform} ${navigator.userAgent}`.toLowerCase();
  if (value.includes('win')) return 'windows';
  if (value.includes('mac')) return 'macos';
  if (value.includes('linux')) return 'linux';
  return undefined;
}

function explainParseError(result: Extract<AgentLinkParseResult, { ok: false }>): Error {
  const error = new Error(result.message);
  error.name = result.code;
  return error;
}

function currentLocalOrigins(): readonly string[] {
  if (import.meta.env.DEV && typeof location !== 'undefined'
    && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
    && ['http:', 'https:'].includes(location.protocol)) {
    return [...DEFAULT_LOCAL_ORIGINS, location.origin];
  }
  return DEFAULT_LOCAL_ORIGINS;
}

/** Shared click dispatcher for both Agent message surfaces. */
export async function openAgentLink(
  rawHref: string | null | undefined,
  runtimeConfig: RuntimeConfig | null | undefined,
): Promise<void> {
  // Agent Markdown historically treats bare domains as web links. Relative
  // file references remain rejected because no trusted base directory exists.
  const parsed = parseAgentLink(rawHref, {
    platform: currentPlatform(), relativeMode: 'web', localOrigins: currentLocalOrigins(),
    isWorkspaceFilePath: (path) => agentFileScopePathForRuntime(path, runtimeConfig) !== null,
  });
  if (!parsed.ok) throw explainParseError(parsed);
  const target: AgentLinkTarget = parsed.target;
  switch (target.kind) {
    case 'anchor':
      return;
    case 'flowix':
      // Notes and code share the same right-column destination. Opening a note
      // deep link must not replace the conversation already shown by the work
      // column (that is what the note card's “打开笔记” action does too).
      await openNoteByDeepLink(target.url, null, { destination: 1, source: 'agent-message' });
      return;
    case 'web':
      await openSurfaceAtPosition({ index: 1, source: 'agent-message', target: { kind: 'web', url: target.url } });
      return;
    case 'external':
      await openUrl(target.url);
      return;
    case 'local-file': {
      // Reserve the latest navigation synchronously. Opening a document can
      // take longer than a later click, so request order must not depend on
      // which navigation promise resolves first.
      const pathKey = localNavigationKey(target.path);
      const navigationId = ++nextLocalNavigationId;
      latestLocalNavigationByPath.set(pathKey, navigationId);
      cancelAgentLocationRequest(target.path);
      let resolvedPath = target.path;
      let resolvedKey = pathKey;
      try {
        const opened = await openPreparedSurfaceInColumn({
          columnId: columnAtIndex(1), source: 'agent-message',
          target: { kind: 'external', path: target.path, scopePath: null },
        }, async (isCurrent) => {
          const prepared = await prepareLocalLinkNavigation({ path: target.path, anchor: target.anchor ?? null }, undefined, { isCurrent });
          if (!prepared) throw new NavigationCancelledError('Local link navigation cancelled');
          const { location } = prepared;
          resolvedPath = location.path;
          resolvedKey = localNavigationKey(location.path);
          if ((latestLocalNavigationByPath.get(resolvedKey) ?? 0) > navigationId) {
            throw new NavigationCancelledError('Local link navigation superseded');
          }
          latestLocalNavigationByPath.set(resolvedKey, navigationId);
          cancelAgentLocationRequest(location.path);
          const scopePath = agentFileScopePathForRuntime(location.path, runtimeConfig) ?? location.notebookPath ?? null;
          if (location.isDirectory) {
            if (location.notebookId && location.notebookPath) {
              return { target: { kind: 'folder-collection' as const, folderPath: location.path,
                notebookId: location.notebookId, notebookPath: location.notebookPath,
                folderName: location.path.split(/[\\/]/).filter(Boolean).pop() ?? location.path } };
            }
            return { target: createFileBrowserTarget(null, scopePath, location.path) };
          }
          return { target: scopePath
            ? { ...createFileBrowserTarget(location.path, scopePath, scopePath),
              ...(location.notebookId ? { notebookId: location.notebookId, notebookContextPath: location.path } : {}) }
            : { kind: 'external' as const, path: location.path, scopePath: null, transitionId: null },
            options: { markdownLocation: location } };
        });
        if (latestLocalNavigationByPath.get(pathKey) !== navigationId) return;
        if (opened.status === 'cancelled' || (!target.location && !target.anchor)) return;
        const viewKind = externalFileViewKind(resolvedPath);
        if (viewKind !== 'markdown' && viewKind !== 'code') {
          toast.info(translate(getCurrentAppLanguage(), 'document.file.locationUnsupported'));
          return;
        }
        publishAgentLocationRequest({
          path: resolvedPath,
          ...(target.location ? { location: target.location } : {}),
          ...(target.anchor ? { anchor: target.anchor } : {}),
          host: (opened.location.runtimeLocation ?? opened.location).host,
          viewId: locationViewId(opened.location),
        });
      } finally {
        for (const key of [pathKey, resolvedKey]) {
          if (latestLocalNavigationByPath.get(key) === navigationId) latestLocalNavigationByPath.delete(key);
        }
      }
      return;
    }
  }
}

/** Shared delegated DOM click handling for both Agent message surfaces. */
export function handleAgentLinkClick(
  event: MouseEvent,
  runtimeConfig: RuntimeConfig | null | undefined,
  onError: (error: unknown, rawHref: string | null) => void,
): boolean {
  const target = event.target instanceof Element ? event.target : null;
  const anchor = target?.closest<HTMLAnchorElement>('a[href]');
  if (!anchor) return false;
  event.preventDefault();
  event.stopPropagation();
  const rawHref = anchor.getAttribute('href');
  void openAgentLink(rawHref, runtimeConfig).catch((error) => onError(error, rawHref));
  return true;
}

/** Compatibility helper for code that only needs a local file path. */
export function localFilePathFromAgentHref(rawHref: string | null | undefined): string | null {
  const parsed = parseAgentLink(rawHref, { localOrigins: currentLocalOrigins() });
  return parsed.ok && parsed.target.kind === 'local-file' ? parsed.target.path : null;
}

export function isMarkdownFilePath(path: string): boolean {
  return /\.(?:md|markdown)$/i.test(path);
}
