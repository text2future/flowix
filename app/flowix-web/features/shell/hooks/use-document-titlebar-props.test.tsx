import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ensureFileDisplayIdentity } from '@/lib/file-display-registry';
import { resolveMainColumnPresentation, resolveMainColumnRuntimePresentation, type MainColumnPresentation } from '@features/surface/presentation';
import { workspaceSurfaceContentPresentation } from '@features/workspace/public/surface-api';
import { useDocumentTitlebarProps, type UseDocumentTitlebarPropsInput } from './use-document-titlebar-props';

const mocks = vi.hoisted(() => ({ openSurfaceInColumn: vi.fn() }));
vi.mock('@features/workspace/public/session-header-api', () => ({ useSessionAddressBar: () => ({ visible: false, toggle: undefined }) }));
vi.mock('@features/workspace/public/session-opening-api', async (importOriginal) => ({
  ...await importOriginal<typeof import('@features/workspace/public/session-opening-api')>(),
  openSurfaceInColumn: mocks.openSurfaceInColumn,
}));

it.each(['note', 'collection'] as const)('derives primary file-browser %s menus from their own notebook context', async (kind) => {
  const path = kind === 'collection' ? '/other/folder/.index.yaml' : '/other/repo/note.md';
  const scopePath = kind === 'collection' ? '/other' : '/other/repo';
  const fileIdentity = ensureFileDisplayIdentity(path);
  const presentation = resolveMainColumnPresentation({
    navigation: { phase: 'committed', showMainColumnLoading: false, requestId: 1,
      target: { kind: 'file-browser', activeFilePath: path, folderPath: scopePath, scopePath, notebookId: 'other',
        fileTreeVisible: true, fileTreeWidth: 220, collectionType: kind === 'collection' ? 'table' : undefined },
      pendingTarget: null, previousTarget: null, failure: null, retryToken: null },
    document: null, emptyMessage: 'Empty',
  });
  const runtime = workspaceSurfaceContentPresentation(kind === 'collection' ? 'file-table' : 'file-markdown');
  const effective = resolveMainColumnRuntimePresentation(presentation, runtime, null);
  const remove = vi.fn().mockResolvedValue(undefined);
  const input: UseDocumentTitlebarPropsInput = {
    mainColumnPresentation: presentation, mainRuntimePresentation: runtime, mainCapabilities: effective.capabilities,
    mainHeaderStyle: effective.chrome, browserColumnVisible: true, mainEditorMode: 'rich', handleSetMainEditorMode: vi.fn(),
    isMemoListHidden: false, handleToggleMemoList: vi.fn(), canNavigateBack: false,
    canNavigateForward: false, handleNavigateBack: vi.fn(), handleNavigateForward: vi.fn(),
    handleCopyFullText: vi.fn(), handleExportMarkdown: vi.fn(), handleSaveAsTemplate: vi.fn(), handleExportWord: vi.fn(),
    handleExportPdf: vi.fn(), handleDeleteExternalFile: remove, mediaActions: undefined, activeExternalSession: null,
    selectedNotebook: { id: 'primary', path: '/primary' } as UseDocumentTitlebarPropsInput['selectedNotebook'],
    notebooks: [{ id: 'other', path: '/other' }],
  };
  let result: ReturnType<typeof useDocumentTitlebarProps> | undefined;
  function Probe() { result = useDocumentTitlebarProps(input); return null; }
  const node = document.createElement('div'); const root = createRoot(node);
  try {
    await act(async () => root.render(<Probe />));
    expect(result!.document).toMatchObject({ isolated: true, target: { fileIdentity,
      scopePath, notebookId: 'other', isOutsideCurrentNotebook: false } });
    // 集合文档与笔记同一套面包屑：集合名代替文件名（`.index.yaml` 无名字，取所在文件夹）。
    expect(result!.breadcrumb).toEqual(kind === 'collection'
      ? [
        { label: 'other', path: '/other', type: 'folder' },
        { label: 'folder', path: '/other/folder', type: 'file' },
      ]
      : [
        { label: 'repo', path: '/other/repo', type: 'folder' },
        { label: 'note', path, type: 'file' },
      ]);
    if (kind === 'collection') {
      expect(result!.collectionDisplay).toMatchObject({ indexPath: path, notebookPath: '/other', notebookId: 'other' });
    } else {
      expect(result!.document.target?.relativePath).toBe('repo/note.md');
      expect(result!.document.target?.indexable).toBe(true);
      expect(result!.contentCapabilities.versionHistory).toBe(true);
      expect(result!.showEditorModeToggle).toBe(true);
    }
    result!.actions.onDeleteExternalFile();
    expect(remove).toHaveBeenCalledExactlyOnceWith(path, scopePath);
  } finally { await act(async () => root.unmount()); }
});

it('falls back to the owning notebook when a file-browser surface has no scopePath', async () => {
  // 文件树/访问空间打开的笔记：surface 的 scopePath 为空，且当前选中的是别的笔记本。
  const path = '/notebooks/小红书运营知识库/08 原则/番茄笔记.md';
  const fileIdentity = ensureFileDisplayIdentity(path);
  const presentation = {
    header: { kind: 'document', document: { externalFilePath: path } },
    chrome: 'document', contentKind: 'file-markdown', capabilities: [],
    content: { status: 'surface', surface: {
      kind: 'file-browser', instanceKey: fileIdentity.displayId, fileIdentity, activeFilePath: path,
      folderPath: '/notebooks/小红书运营知识库/08 原则', scopePath: null, notebookId: null,
      fileTreeVisible: true, fileTreeWidth: 220,
    } },
  } as unknown as MainColumnPresentation;
  const runtime = workspaceSurfaceContentPresentation('file-markdown');
  const input: UseDocumentTitlebarPropsInput = {
    mainColumnPresentation: presentation, mainRuntimePresentation: runtime, mainCapabilities: [],
    mainHeaderStyle: 'document', browserColumnVisible: true, mainEditorMode: 'rich', handleSetMainEditorMode: vi.fn(),
    isMemoListHidden: false, handleToggleMemoList: vi.fn(), canNavigateBack: false,
    canNavigateForward: false, handleNavigateBack: vi.fn(), handleNavigateForward: vi.fn(),
    handleCopyFullText: vi.fn(), handleExportMarkdown: vi.fn(), handleSaveAsTemplate: vi.fn(), handleExportWord: vi.fn(),
    handleExportPdf: vi.fn(), handleDeleteExternalFile: vi.fn().mockResolvedValue(undefined), mediaActions: undefined,
    activeExternalSession: null,
    selectedNotebook: { id: 'other', path: '/notebooks/其他库' } as UseDocumentTitlebarPropsInput['selectedNotebook'],
    notebooks: [{ id: 'owned', path: '/notebooks/小红书运营知识库' }, { id: 'other', path: '/notebooks/其他库' }],
  };
  let result: ReturnType<typeof useDocumentTitlebarProps> | undefined;
  function Probe() { result = useDocumentTitlebarProps(input); return null; }
  const node = document.createElement('div'); const root = createRoot(node);
  try {
    await act(async () => root.render(<Probe />));
    expect(result!.breadcrumb).toEqual([
      { label: '小红书运营知识库', path: '/notebooks/小红书运营知识库', type: 'folder' },
      { label: '08 原则', path: '/notebooks/小红书运营知识库/08 原则', type: 'folder' },
      { label: '番茄笔记', path, type: 'file' },
    ]);
  } finally { await act(async () => root.unmount()); }
});

it('describes an external note nobody owns by its own folder, without a tree anchor', async () => {
  // Finder 直接打开的 .md：不在任何笔记本下、没有 scope、也没有文件树根。
  // Markdown 从不上报标题，这条 detached 路径就是标题栏唯一的身份。
  const path = '/Users/rop/Desktop/会议记录.md';
  const fileIdentity = ensureFileDisplayIdentity(path);
  const presentation = {
    header: { kind: 'document', document: { externalFilePath: path } },
    chrome: 'document', contentKind: 'file-markdown', capabilities: [],
    content: { status: 'surface', surface: { kind: 'md', fileIdentity, externalFilePath: path } },
  } as unknown as MainColumnPresentation;
  const input: UseDocumentTitlebarPropsInput = {
    mainColumnPresentation: presentation, mainRuntimePresentation: workspaceSurfaceContentPresentation('file-markdown'),
    mainCapabilities: [], mainHeaderStyle: 'document', browserColumnVisible: false, mainEditorMode: 'rich',
    handleSetMainEditorMode: vi.fn(), isMemoListHidden: false, handleToggleMemoList: vi.fn(), canNavigateBack: false,
    canNavigateForward: false, handleNavigateBack: vi.fn(), handleNavigateForward: vi.fn(), handleCopyFullText: vi.fn(),
    handleExportMarkdown: vi.fn(), handleSaveAsTemplate: vi.fn(), handleExportWord: vi.fn(), handleExportPdf: vi.fn(),
    handleDeleteExternalFile: vi.fn().mockResolvedValue(undefined), mediaActions: undefined, activeExternalSession: null,
    selectedNotebook: { id: 'other', path: '/notebooks/其他库' } as UseDocumentTitlebarPropsInput['selectedNotebook'],
    notebooks: [{ id: 'other', path: '/notebooks/其他库' }],
  };
  let result: ReturnType<typeof useDocumentTitlebarProps> | undefined;
  function Probe() { result = useDocumentTitlebarProps(input); return null; }
  const node = document.createElement('div'); const root = createRoot(node);
  try {
    await act(async () => root.render(<Probe />));
    expect(result!.breadcrumb).toEqual([
      { label: 'Users', path: '/Users', type: 'folder', detached: true },
      { label: 'rop', path: '/Users/rop', type: 'folder', detached: true },
      { label: 'Desktop', path: '/Users/rop/Desktop', type: 'folder', detached: true },
      { label: '会议记录', path, type: 'file' },
    ]);
  } finally { await act(async () => root.unmount()); }
});

it('derives the notebook path breadcrumb for a note opened from the access space', async () => {
  // 访问空间打开笔记：target 是 external，scopePath 就是笔记本路径。
  const path = '/book/sub/note.md';
  const fileIdentity = ensureFileDisplayIdentity(path);
  const presentation = {
    header: { kind: 'document', document: { externalFilePath: path } },
    chrome: 'document', contentKind: 'file-markdown', capabilities: [],
    content: { status: 'surface', surface: { kind: 'md', instanceKey: fileIdentity.displayId, fileIdentity, props: {} } },
  } as unknown as MainColumnPresentation;
  const runtime = workspaceSurfaceContentPresentation('file-markdown');
  const remove = vi.fn().mockResolvedValue(undefined);
  const input: UseDocumentTitlebarPropsInput = {
    mainColumnPresentation: presentation, mainRuntimePresentation: runtime, mainCapabilities: [],
    mainHeaderStyle: 'document', browserColumnVisible: true, mainEditorMode: 'rich', handleSetMainEditorMode: vi.fn(),
    isMemoListHidden: false, handleToggleMemoList: vi.fn(), canNavigateBack: false,
    canNavigateForward: false, handleNavigateBack: vi.fn(), handleNavigateForward: vi.fn(),
    handleCopyFullText: vi.fn(), handleExportMarkdown: vi.fn(), handleSaveAsTemplate: vi.fn(), handleExportWord: vi.fn(),
    handleExportPdf: vi.fn(), handleDeleteExternalFile: remove, mediaActions: undefined,
    activeExternalSession: { fileIdentity, scopePath: '/book', notebookId: 'book', notebookPath: '/book',
      relativePath: 'sub/note.md', indexable: true, openedAt: 0, transitionId: 0 },
    selectedNotebook: { id: 'book', path: '/book' } as UseDocumentTitlebarPropsInput['selectedNotebook'],
  };
  let result: ReturnType<typeof useDocumentTitlebarProps> | undefined;
  function Probe() { result = useDocumentTitlebarProps(input); return null; }
  const node = document.createElement('div'); const root = createRoot(node);
  try {
    await act(async () => root.render(<Probe />));
    // markdown 不上报标题，面包屑必须是 header 身份的唯一来源。
    expect(result!.navigation.title).toBeUndefined();
    expect(result!.breadcrumb).toEqual([
      { label: 'book', path: '/book', type: 'folder' },
      { label: 'sub', path: '/book/sub', type: 'folder' },
      { label: 'note', path: '/book/sub/note.md', type: 'file' },
    ]);
  } finally { await act(async () => root.unmount()); }
});

it('keeps Work file-browser ownership and tree preferences when opening a breadcrumb file', async () => {
  const path = '/book/repo/current.md';
  const fileIdentity = ensureFileDisplayIdentity(path);
  const presentation = {
    header: { kind: 'document', document: { externalFilePath: path } },
    chrome: 'document', contentKind: 'file-markdown', capabilities: [],
    content: { status: 'surface', surface: { kind: 'md', instanceKey: fileIdentity.displayId, fileIdentity, props: {} } },
  } as unknown as MainColumnPresentation;
  const runtime = workspaceSurfaceContentPresentation('file-markdown');
  const fileBrowserContext = {
    notebookId: 'book', scopePath: '/book/repo', folderPath: '/book/repo',
    fileTreeVisible: false, fileTreeWidth: 312,
  };
  mocks.openSurfaceInColumn.mockResolvedValue({ status: 'opened' });
  const input: UseDocumentTitlebarPropsInput = {
    mainColumnPresentation: presentation, mainRuntimePresentation: runtime, mainCapabilities: [],
    mainHeaderStyle: 'document', browserColumnVisible: true, mainEditorMode: 'rich', handleSetMainEditorMode: vi.fn(),
    isMemoListHidden: false, handleToggleMemoList: vi.fn(), canNavigateBack: false,
    canNavigateForward: false, handleNavigateBack: vi.fn(), handleNavigateForward: vi.fn(),
    handleCopyFullText: vi.fn(), handleExportMarkdown: vi.fn(), handleSaveAsTemplate: vi.fn(), handleExportWord: vi.fn(),
    handleExportPdf: vi.fn(), handleDeleteExternalFile: vi.fn().mockResolvedValue(undefined), mediaActions: undefined,
    activeExternalSession: { fileIdentity, scopePath: '/book/repo', notebookId: 'book', notebookPath: '/book',
      relativePath: 'repo/current.md', indexable: true, openedAt: 0, transitionId: 0 },
    selectedNotebook: { id: 'book', path: '/book' } as UseDocumentTitlebarPropsInput['selectedNotebook'],
    fileBrowserContext,
  };
  let result: ReturnType<typeof useDocumentTitlebarProps> | undefined;
  function Probe() { result = useDocumentTitlebarProps(input); return null; }
  const node = document.createElement('div'); const root = createRoot(node);
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => result!.onBreadcrumbFileOpen?.('/book/repo/sub/next.md', '/book/repo/sub'));
    expect(mocks.openSurfaceInColumn).toHaveBeenCalledWith({
      columnId: 'column-1',
      target: {
        kind: 'external', path: '/book/repo/sub/next.md', scopePath: '/book/repo', transitionId: null,
        fileBrowser: {
          notebookId: 'book', scopePath: '/book/repo', folderPath: '/book/repo/sub',
          fileTreeVisible: false, fileTreeWidth: 312,
        },
      },
    });
  } finally {
    await act(async () => root.unmount());
    mocks.openSurfaceInColumn.mockReset();
  }
});
