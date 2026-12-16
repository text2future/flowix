import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceHeader } from './workspace-header';
import { ColumnProvider } from './column-environment';
import { useNoteStore } from '@features/memo/store/note-store';
import type { SessionNavigationEntry } from '@features/workspace/public/session-navigation-api';
import type { WorkspaceColumnId } from '@features/workspace/public/surface-api';
import { useWorkspaceSessionStore } from '@features/workspace/store/workspace-session-store';
import { getAgentType } from '@/lib/agent-types';
import { PROPERTY_ICON_OPTIONS } from '@features/document/properties/property-icons';

vi.mock('./workspace-column-context-menu', () => ({ WorkspaceColumnContextMenu: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@features/workspace/public/browser-column-api', () => ({ hideBrowserColumn: vi.fn(), toggleBrowserColumn: vi.fn(), useBrowserColumnVisible: () => false }));
vi.mock('@features/document/public/header-api', () => ({
  SurfaceHeaderIcon: () => null,
}));
vi.mock('@/lib/i18n', async (original) => ({ ...await original<typeof import('@/lib/i18n')>(), useI18n: () => ({ t: (key: string) => key }) }));
let root: Root;
let node: HTMLDivElement;
const back = vi.fn(); const sidebar = vi.fn(); const close = vi.fn();
const navigateHistory = vi.hoisted(() => vi.fn(async () => true));
const getConversationTypes = vi.hoisted(() => vi.fn(async () => new Map([['codex-session', 'codex'], ['claude-session', 'claudecode']])));
const collectionSnapshots = vi.hoisted(() => new Map<string, unknown>());
vi.mock('@features/collection/use-collection-summary', () => ({
  useCollectionSummary: (path: string, scope: string) => [collectionSnapshots.get(`${scope}:${path}`) ?? 'missing'],
}));
vi.mock('@features/agent/public/workspace-session-api', async (original) => ({
  ...await original<typeof import('@features/agent/public/workspace-session-api')>(),
  getWorkspaceAgentConversationTypes: getConversationTypes,
}));
vi.mock('@features/workspace/public/session-navigation-api', async (original) => ({
  ...await original<typeof import('@features/workspace/public/session-navigation-api')>(),
  navigateWorkspaceSession: navigateHistory,
}));
beforeEach(() => { node = document.createElement('div'); document.body.append(node); root = createRoot(node); });
afterEach(async () => {
  await act(async () => root.unmount());
  node.remove(); vi.clearAllMocks();
});
const button = (label: string) => node.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
function Header({ physicalHost }: { physicalHost: WorkspaceColumnId }) {
  return <ColumnProvider value={{ index: physicalHost === 'column-1' ? 0 : 1, browserVisible: true, sidebarHidden: true, onToggleSidebar: sidebar }}>
    <WorkspaceHeader columnId="column-1" isWindows presentation={{ identity: { title: 'Same document' } }}
      sidebar={{ hidden: true, onToggle: sidebar }}
      navigation={{ canNavigateBack: true, canNavigateForward: false, onNavigateBack: back, onNavigateForward: vi.fn() }}
      onCloseColumn={close} actions={() => <button>document commands</button>} />
  </ColumnProvider>;
}

it('placement changes column controls and window spacing while preserving content and navigation', async () => {
  await act(async () => root.render(<Header physicalHost="column-2" />));
  expect(button('tabWindow.closeColumn')).not.toBeNull();
  expect(button('document.titlebar.showSidebar')).toBeNull();
  expect(node.querySelector('header')!.className).toContain('pr-[var(--window-controls-width)]');
  await act(async () => button('tabWindow.closeColumn')!.click()); expect(close).toHaveBeenCalledOnce();
  await act(async () => root.render(<Header physicalHost="column-1" />));
  expect(button('tabWindow.closeColumn')).toBeNull();
  expect(button('document.titlebar.showSidebar')).not.toBeNull();
  expect(node.querySelector('header')!.className).toContain('pr-0');
  expect(node.textContent).toContain('Same document'); expect(node.textContent).toContain('document commands');
  await act(async () => button('document.titlebar.back')!.click()); expect(back).toHaveBeenCalledOnce();
});

it.each(['column-1', 'column-2'] as const)('opens only %s history on title hover after a swap', async (columnId) => {
  const store = useWorkspaceSessionStore.getState();
  store.reset();
  try {
    for (const id of ['column-1', 'column-2'] as const) {
      store.commitTarget(id, { kind: 'web', url: `https://${id}.example/` }, { history: 'push' });
      store.commitTarget(id, { kind: 'web', url: 'https://current.example/' }, { history: 'push' });
    }
    store.swapColumnContents();
    await act(async () => root.render(<WorkspaceHeader columnId={columnId} isWindows={false}
      presentation={{ identity: { title: 'Current' } }}
      breadcrumb={columnId === 'column-1' ? [{ label: 'Folder', type: 'folder' }, { label: 'Current', type: 'file' }] : null}
      sidebar={{ hidden: false, onToggle: vi.fn() }}
      navigation={{ canNavigateBack: true, canNavigateForward: false, onNavigateBack: back, onNavigateForward: vi.fn() }} />));

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    const trigger = button('document.titlebar.historyFor')!;
    expect(trigger.textContent).toBe('Current');
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    const popup = document.querySelector('[role="dialog"]')!;
    expect(popup.querySelector(':scope > h2')?.textContent).toBe('document.titlebar.historyEntries');
    const entries = [...popup.querySelectorAll<HTMLButtonElement>('.popup-scroll-area__viewport li button')];
    expect(entries.map((item) => item.textContent)).toEqual([`https://${columnId}.example/`]);
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
      entries[0].dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }));
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(popup.isConnected).toBe(true);

    await act(async () => entries[0].click());
    const { backStack } = useWorkspaceSessionStore.getState().sessions[columnId].navigation;
    expect(navigateHistory).toHaveBeenCalledExactlyOnceWith(columnId, 'back', backStack[0].id);
    expect(popup.isConnected).toBe(false);
  } finally {
    await act(async () => store.reset());
  }
});

it('shows file names without folder paths', async () => {
  const store = useWorkspaceSessionStore.getState();
  store.reset();
  try {
    for (const path of ['/notes/root.md', '/notes/folder/Plan.md', '/notes/nested/sub/Inner.md', '/outside/first/Plan.md', '/current.md']) {
      store.commitTarget('column-1', { kind: 'external', path, scopePath: null, transitionId: null }, { history: 'push' });
    }
    await act(async () => root.render(<Header physicalHost="column-1" />));
    await act(async () => button('document.titlebar.historyFor')!.click());
    const entries = [...document.querySelectorAll('[role="dialog"] li button')];
    expect(entries.map((item) => item.textContent)).toEqual(['Plan', 'Inner', 'Plan', 'root']);
  } finally {
    await act(async () => store.reset());
  }
});

it('shows file and conversation icons for their respective types', async () => {
  const store = useWorkspaceSessionStore.getState();
  store.reset();
  try {
    for (const path of ['/note.md', '/reference.pdf']) {
      store.commitTarget('column-1', { kind: 'external', path, scopePath: null, transitionId: null }, { history: 'push' });
    }
    for (const instanceId of ['codex-session', 'claude-session', 'missing-session']) {
      store.commitTarget('column-1', { kind: 'agent-conversation', instanceId }, { history: 'push', title: instanceId });
    }
    store.commitTarget('column-1', { kind: 'web', url: 'https://current.example/' }, { history: 'push' });
    await act(async () => root.render(<Header physicalHost="column-1" />));
    await act(async () => button('document.titlebar.historyFor')!.click());

    const row = (title: string) => document.querySelector(`[role="dialog"] button[title="${title}"]`);
    expect(row('note')?.querySelector('svg.note-content-icon')).not.toBeNull();
    expect(row('reference.pdf')?.querySelector('svg path[fill="#FF5959"]')).not.toBeNull();
    expect(row('codex-session')?.querySelector('img')?.getAttribute('src')).toBe(getAgentType('codex').icon);
    expect(row('claude-session')?.querySelector('img')?.getAttribute('src')).toBe(getAgentType('claudecode').icon);
    expect(row('missing-session')?.querySelector('svg.lucide-message-square')).not.toBeNull();
    expect(getConversationTypes).toHaveBeenCalledExactlyOnceWith(['missing-session', 'claude-session', 'codex-session']);
  } finally {
    await act(async () => store.reset());
  }
});

it('uses file-tree collection icons for current and legacy targets', async () => {
  const store = useWorkspaceSessionStore.getState();
  const { notebooks } = useNoteStore.getState();
  const reference = { kind: 'collection-reference', notebookId: 'book', collectionId: 'assets' } as const;
  const icon = PROPERTY_ICON_OPTIONS[0]!;
  collectionSnapshots.set('/book:/book/assets.lib.yaml', {
    views: [{ domain: 'assets' }], properties: { icon: { value: icon.value } },
  });
  const rows: [string, SessionNavigationEntry['target']][] = [
    ['Hybrid', { kind: 'collection', notebookId: 'book', notebookPath: '/book', collectionId: 'hybrid',
      displayId: 'hybrid', collectionType: 'hybrid', filePath: '/book/hybrid.yaml', name: 'Hybrid', viewId: null }],
    ['Browser', { kind: 'file-browser', activeFilePath: '/book/browser.yaml', folderPath: '/book', scopePath: '/book',
      notebookId: 'book', fileTreeVisible: true, fileTreeWidth: 220, collectionType: 'table' }],
    ['Assets', { ...reference, relativePathHint: 'assets.lib.yaml' }],
    ['Unknown path', { ...reference, collectionId: 'unknown' }],
    ['Work docs', { kind: 'external', path: '/book/work.workdocs.yaml', scopePath: null, transitionId: null }],
    ['Folder index', { kind: 'external', path: '/book/folder/.index.yaml', scopePath: '/book', transitionId: null }],
    ['Plain YAML', { kind: 'external', path: '/book/plain.yaml', scopePath: '/book', transitionId: null }],
  ];
  store.reset();
  useNoteStore.setState({ notebooks: [{ id: 'book', path: '/book' }] as typeof notebooks });
  store.updateSession('column-1', (session) => ({ ...session, navigation: { ...session.navigation,
    backStack: rows.map(([title, target]) => ({ id: title, title, target, icon: null, openedAt: 1 })),
  } }));
  try {
    await act(async () => root.render(<Header physicalHost="column-1" />));
    await act(async () => button('document.titlebar.historyFor')!.click());

    const row = (title: string) => document.querySelector(`[role="dialog"] button[title="${title}"]`)!;
    const databaseIcon = row('Hybrid').querySelector('svg')!;
    expect(databaseIcon.querySelector('ellipse')).not.toBeNull();
    for (const title of ['Browser', 'Unknown path', 'Work docs']) {
      expect(row(title).querySelector('svg')?.innerHTML).toBe(databaseIcon.innerHTML);
    }
    expect(row('Folder index').querySelector('svg[viewBox="0 0 18 18"] path')).not.toBeNull();
    expect(row('Folder index').querySelector('ellipse')).toBeNull();
    expect(row('Plain YAML').querySelector('ellipse')).toBeNull();
    await vi.waitFor(() => expect(row('Assets').querySelector('img')?.getAttribute('src')).toBe(icon.src));
  } finally {
    collectionSnapshots.clear();
    useNoteStore.setState({ notebooks });
    await act(async () => store.reset());
  }
});
