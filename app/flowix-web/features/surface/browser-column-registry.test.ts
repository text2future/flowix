import { describe, expect, it, vi } from 'vitest';
import { getBrowserColumnSurfaceDefinition, browserColumnSurfaceSupports, resolveBrowserColumnSurface, type BrowserColumnSurface } from './browser-column-registry';
import { workspaceSurfaceRendererRegistry } from './workspace-surface-renderer-registry';

const openAtPosition = vi.hoisted(() => vi.fn());
const openInColumn = vi.hoisted(() => vi.fn());
vi.mock('@features/workspace/public/open-surface-api', async (original) => ({
  ...await original<typeof import('@features/workspace/public/open-surface-api')>(),
  openSurfaceAtPosition: openAtPosition,
}));
vi.mock('@features/workspace/public/session-opening-api', async (original) => ({
  ...await original<typeof import('@features/workspace/public/session-opening-api')>(),
  openSurfaceInColumn: openInColumn,
}));

const base = { surfaceId: 'tab-1', instanceKey: 'tab:tab-1' };

describe('Browser surface adapter', () => {
  it('opens a different file without carrying the source collection metadata across', () => {
    const target = {
      kind: 'file-browser' as const, activeFilePath: '/book/Projects.index.yaml', folderPath: '/book',
      scopePath: '/book', notebookId: 'book', fileTreeVisible: true, fileTreeWidth: 240,
      collectionType: 'hybrid' as const, collectionUnavailableReason: 'Collection unavailable',
      collectionDisplay: { displayId: 'projects', notebookId: 'book', collectionId: 'projects', viewId: null },
    };
    const surface = resolveBrowserColumnSurface({ id: 'projects', title: 'Projects', icon: null, target }, { columnId: 'column-1' });
    const nextPath = '/book/Plan.md';
    const reset = { activeFilePath: nextPath, collectionDisplay: undefined, collectionType: undefined, collectionUnavailableReason: undefined };

    surface.onOpenFileInNewTab(nextPath);
    expect(openAtPosition).toHaveBeenCalledExactlyOnceWith({ index: 1, target: { ...target, ...reset, folderPath: null } });

    surface.onSelectFile(nextPath);
    expect(openInColumn).toHaveBeenCalledExactlyOnceWith({ columnId: 'column-1', target: { ...target, ...reset } });
    expect(surface.collectionType).toBe('hybrid');
  });

  it('uses common appearance and capabilities for conversation, media and web', () => {
    const surfaces: BrowserColumnSurface[] = [
      { ...base, kind: 'agent-conversation', instanceId: 'agent-1' },
      { ...base, kind: 'media', fileIdentity: { path: '/book/a.png', displayId: 'a' }, notebookId: 'book', notebookPath: '/book', resourceKind: 'image' },
      { ...base, kind: 'web', url: 'https://example.com', title: 'example', runtime: null },
    ];
    for (const surface of surfaces) {
      const definition = getBrowserColumnSurfaceDefinition(surface);
      expect(definition.appearance).toBe(workspaceSurfaceRendererRegistry[surface.kind].appearance);
      expect(definition.capabilities).toBe(workspaceSurfaceRendererRegistry[surface.kind].capabilities);
    }
  });

  it.each([
    ['/book/a.md', 'edit', true], ['/book/a.png', 'zoom', true], ['/book/a.png', 'edit', false],
    ['/book/a.docx', 'edit', false],
  ] as const)('derives %s capabilities from its active content', (path, capability, enabled) => {
    const surface: BrowserColumnSurface = {
      ...base, kind: 'file-browser', activeFilePath: path, fileIdentity: { path, displayId: path },
      scopePath: '/book', notebookId: 'book', folderPath: null, fileTreeVisible: false, fileTreeWidth: 220,
      documentProps: { isExternalDocument: true }, onSelectFile: () => {}, onOpenFileInNewTab: () => {},
      onContextChange: () => {}, onTreeVisibleChange: () => {}, onTreeWidthChange: () => {},
    };
    expect(browserColumnSurfaceSupports(surface, capability)).toBe(enabled);
  });
});
