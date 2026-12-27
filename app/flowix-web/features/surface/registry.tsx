'use client';

import { useMemo, useCallback, type ReactNode } from 'react';
import type {
  MainColumnContentPresentation, MainColumnSurface,
  MainColumnSurfaceCapability, MainColumnSurfaceChrome,
} from './types';
import { workspaceSurfaceAppearance } from '@features/workspace/public/surface-api';
import type { WorkspaceSurfaceKind } from '@features/workspace/public/surface-api';
import type { SurfaceAppearance } from '@features/workspace/public/surface-api';
import { getWorkspaceSurfaceRendererDefinition } from './workspace-surface-renderer-registry';
import { WorkspaceSurfaceStateView } from './workspace-surface-state-view';
import { surfaceRenderPolicy } from './surface-render-policy';
import { SurfaceHostView } from './surface-host-view';
import { useDocumentStore } from '@features/document/store/document-store';

import { primaryCurrentEntryId, updatePrimarySurfaceMetadata } from '@features/workspace/public/session-runtime-api';
import { workspaceSurfaceRendererDataFromMainColumnSurface } from './main-column-surface-adapter';
import { reportEmptyWorkspaceSurfaceForIdentity } from './workspace-surface-runtime';

export interface MainColumnSurfaceDefinition {
  contentKind: WorkspaceSurfaceKind;
  appearance: Readonly<SurfaceAppearance>;
  chrome: MainColumnSurfaceChrome;
  capabilities: readonly MainColumnSurfaceCapability[];
}

/** Work adapts navigation data; mounting belongs to SurfaceHostView. */
export function getMainColumnSurfaceDefinition(
  surface: MainColumnSurface,
): MainColumnSurfaceDefinition {
  const data = workspaceSurfaceRendererDataFromMainColumnSurface(surface);
  const definition = getWorkspaceSurfaceRendererDefinition(data);
  return {
    contentKind: data.kind,
    appearance: definition.appearance,
    chrome: definition.appearance.headerStyle,
    capabilities: definition.capabilities,
  };
}

function initialFocusForSurface(surface: MainColumnSurface): 'title' | 'body' | undefined {
  if (!('props' in surface) || !surface.props || !('initialFocus' in surface.props)) return undefined;
  const value = surface.props.initialFocus;
  return value === 'title' || value === 'body' ? value : undefined;
}

function initialPageForSurface(surface: MainColumnSurface): number | undefined {
  if (!('props' in surface) || !surface.props || !('initialPage' in surface.props)) return undefined;
  const value = surface.props.initialPage;
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? value : undefined;
}

export function surfaceSupports(
  surface: MainColumnSurface,
  capability: MainColumnSurfaceCapability,
): boolean {
  return getMainColumnSurfaceDefinition(surface).capabilities.includes(capability);
}

function transitionForSurface(surface: MainColumnSurface): { id: number; finishOnMount: boolean } | null {
  let id: number | null = null;
  let finishOnMount = false;
  switch (surface.kind) {
    case 'csv-file':
      id = surface.transitionId ?? null;
      finishOnMount = true;
      break;
    case 'image-file':
    case 'video-file':
    case 'unavailable-file':
      id = surface.props.transitionId ?? null;
      finishOnMount = true;
      break;
    case 'md':
    case 'code':
    case 'html-file':
    case 'mindmap':
    case 'html':
    case 'json':
    case 'text':
    case 'plugin-artifact':
      id = surface.props.transitionId ?? null;
      break;
    case 'table-file':
      id = 'transitionId' in surface.props && typeof surface.props.transitionId === 'number'
        ? surface.props.transitionId : null;
      break;
    default:
      break;
  }
  return typeof id === 'number' ? { id, finishOnMount } : null;
}

function MainColumnSurfaceMount({ surface, focused, webAddressBarVisible }: { surface: MainColumnSurface; focused: boolean; webAddressBarVisible: boolean }) {
  const entryId = primaryCurrentEntryId();
  const viewId = surface.instanceKey;
  // A fresh policy would retrigger the file browser's layout report on every host update.
  const policy = useMemo(() => surfaceRenderPolicy('column-1', viewId), [viewId]);
  const transition = transitionForSurface(surface);
  const writeMetadata = useCallback((update: Parameters<typeof updatePrimarySurfaceMetadata>[1]) => {
    updatePrimarySurfaceMetadata(entryId, update);
  }, [entryId]);
  const settleTransition = useCallback((transitionId: number, outcome: 'ready' | 'unavailable') => {
    useDocumentStore.getState().finishDocumentTransition(transitionId, outcome);
  }, []);

  return <SurfaceHostView
    surface={workspaceSurfaceRendererDataFromMainColumnSurface(surface)}
    columnId="column-1"
    viewId={viewId}
    sessionEntryId={surface.sessionEntryId}
    focused={focused}
    readOnly={'props' in surface && 'readOnly' in surface.props ? Boolean(surface.props.readOnly) : false}
    initialFocus={initialFocusForSurface(surface)}
    initialPage={initialPageForSurface(surface)}
    presentationScope={`${surface.kind}:${surface.instanceKey}:${'fileIdentity' in surface ? surface.fileIdentity?.path ?? '' : ''}`}
    policy={policy}
    transitionId={transition?.id ?? null}
    transitionFinishOnMount={transition?.finishOnMount ?? false}
    settleTransition={settleTransition}
    webAddressBarVisible={webAddressBarVisible}
    writeMetadata={writeMetadata}
  />;
}

export function MainColumnSurfaceHost({ surface, focused = false, webAddressBarVisible = false }: { surface: MainColumnSurface; focused?: boolean; webAddressBarVisible?: boolean }) {
  const instanceKey = `${surface.kind}:${surface.instanceKey}`;
  return <MainColumnSurfaceMount key={instanceKey} surface={surface} focused={focused} webAddressBarVisible={webAddressBarVisible} />;
}

export function MainColumnContentHost({ content, focused = false, startupIdentity = '', webAddressBarVisible = false, renderNoTargetEmpty }: {
  content: MainColumnContentPresentation;
  focused?: boolean;
  startupIdentity?: string;
  webAddressBarVisible?: boolean;
  /** Column creation controls belong to the shell, so the shell supplies this view. */
  renderNoTargetEmpty?: () => ReactNode;
}) {
  if (content.status === 'empty') {
    reportEmptyWorkspaceSurfaceForIdentity('column-1', startupIdentity);
    if (content.reason === 'no-target' && renderNoTargetEmpty) return <>{renderNoTargetEmpty()}</>;
    const baseAppearance = content.tone === 'agent' ? workspaceSurfaceAppearance('agent-conversation')
      : workspaceSurfaceAppearance('file-markdown');
    const appearance = content.actions?.length ? { ...baseAppearance, emptyDecoration: 'none' as const } : baseAppearance;
    return <WorkspaceSurfaceStateView
      appearance={appearance}
      state={{ status: 'empty', reason: content.reason, message: { key: 'document.file.loading' }, actions: content.actions }}
      messageOverride={content.message}
    />;
  }

  return <MainColumnSurfaceHost surface={content.surface} focused={focused} webAddressBarVisible={webAddressBarVisible} />;
}
