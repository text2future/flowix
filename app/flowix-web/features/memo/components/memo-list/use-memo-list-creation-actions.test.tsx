import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  getDirChildren: vi.fn(),
  getNotebookViewPreferences: vi.fn(),
  openNotebookNote: vi.fn(),
  upsertCreatedNote: vi.fn(),
  setProperties: vi.fn(),
  setActiveFilter: vi.fn(),
  readDocument: vi.fn(),
  writeDocument: vi.fn(),
  getPropertyPresets: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@/lib/i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock('@/lib/toast', () => ({
  toast: { error: mocks.toastError },
}));

vi.mock('@features/document/public/path-properties', () => ({
  setDocumentProperties: mocks.setProperties,
}));

vi.mock('@features/properties/public/preset-api', () => ({
  getPropertyPresets: mocks.getPropertyPresets,
}));

vi.mock('@features/memo/services/note-repository', () => ({
  noteRepository: { create: mocks.create },
}));

vi.mock('@features/memo/use-cases/open-notebook-note', () => ({
  openNotebookNote: mocks.openNotebookNote,
}));

vi.mock('@features/memo/store/custom-filter-store', () => ({
  useCustomFilterStore: { getState: () => ({ filtersByNotebook: {} }) },
}));

vi.mock('@features/memo/store/note-store', () => ({
  // 与真实的 getVisibleCreateFilter 保持一致：只有侧边栏能表达的筛选会被保留。
  getVisibleCreateFilter: (filter: string) => (
    filter === 'agents' || filter === 'todos' || filter === 'color' || filter === 'custom' ? 'all' : filter
  ),
  useNoteStore: { getState: () => ({ upsertCreatedNote: mocks.upsertCreatedNote }) },
}));

vi.mock('@platform/tauri/client', () => ({
  files: {
    getDirChildren: mocks.getDirChildren,
    getNotebookViewPreferences: mocks.getNotebookViewPreferences,
  },
  notes: {
    readDocument: mocks.readDocument,
    writeDocument: mocks.writeDocument,
  },
}));

import { useMemoListCreationActions } from './use-memo-list-creation-actions';

const notebook = {
  id: 'notebook-1', name: 'Book', path: '/book', createdAt: 0, updatedAt: 0, isDefault: true,
};

interface HarnessProps {
  folderMode: boolean;
  mainTargetParentPath: string | null;
  dataCondition?: Parameters<typeof useMemoListCreationActions>[0]['dataCondition'];
  activeFilter?: 'all' | 'todos' | 'tagged' | 'color';
  colorFilter?: Parameters<typeof useMemoListCreationActions>[0]['colorFilter'];
}

describe('memo list creation defaults', () => {
  let root: Root;
  let createMemo: (parent?: string) => Promise<void>;
  const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

  function Harness({
    folderMode,
    mainTargetParentPath,
    dataCondition = null,
    activeFilter = 'all',
    colorFilter = 'any',
  }: HarnessProps) {
    ({ handleCreateMemo: createMemo } = useMemoListCreationActions({
      notebook,
      activeFilter,
      activeTagId: null,
      activeCustomFilterId: null,
      activeCustomFilter: null,
      folderMode,
      mainTargetParentPath,
      dataCondition,
      colorFilter,
      loadNotebookFilters: vi.fn().mockResolvedValue(undefined),
      setActiveFilter: mocks.setActiveFilter,
      setSelectedTagId: vi.fn(),
      prepareForInsert: vi.fn(),
    }));
    return null;
  }

  async function mount(props: HarnessProps) {
    await act(async () => {
      root.render(createElement(Harness, props));
    });
  }

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    mocks.create.mockReset().mockResolvedValue({
      notebookId: 'notebook-1', relativePath: 'projects/untitled.md', path: '/book/projects/untitled.md',
      initialContent: '', entry: {},
    });
    mocks.getDirChildren.mockReset().mockResolvedValue([]);
    mocks.getNotebookViewPreferences.mockReset().mockResolvedValue({ defaultCreateFolder: 'inbox' });
    mocks.openNotebookNote.mockReset().mockResolvedValue(undefined);
    mocks.upsertCreatedNote.mockReset();
    mocks.setProperties.mockReset().mockResolvedValue(true);
    mocks.setActiveFilter.mockReset();
    mocks.readDocument.mockReset().mockResolvedValue('');
    mocks.writeDocument.mockReset().mockResolvedValue({ path: '/book/projects/untitled.md', content: '' });
    mocks.getPropertyPresets.mockReset().mockReturnValue([
      { id: 'status-field', key: 'status', type: 'Text' },
      { id: 'score-field', key: 'score', type: 'Number' },
      { id: 'estimate-field', key: 'estimate', type: 'Number' },
    ]);
    mocks.toastError.mockReset();
    root = createRoot(document.createElement('div'));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
  });

  function createdParent(): unknown {
    return mocks.create.mock.calls.at(-1)?.[2];
  }

  it('creates into the filtered folder in list mode', async () => {
    await mount({ folderMode: false, mainTargetParentPath: '/book/main', dataCondition: { path: 'projects' } });
    await act(async () => { await createMemo(); });
    expect(createdParent()).toBe('projects');
  });

  it('keeps the folder-tree destination in folder mode', async () => {
    await mount({ folderMode: true, mainTargetParentPath: '/book/tree-folder', dataCondition: { path: 'projects' } });
    await act(async () => { await createMemo(); });
    expect(createdParent()).toBe('tree-folder');
  });

  it('falls back to the saved default folder without a location filter', async () => {
    await mount({ folderMode: false, mainTargetParentPath: '/book/main', dataCondition: null });
    await act(async () => { await createMemo(); });
    expect(createdParent()).toBe('inbox');
  });

  it('lets an explicit parent win over the filtered folder', async () => {
    await mount({ folderMode: false, mainTargetParentPath: null, dataCondition: { path: 'projects' } });
    await act(async () => { await createMemo('explicit/folder'); });
    expect(createdParent()).toBe('explicit/folder');
  });

  it('writes the property rules a new note can satisfy', async () => {
    await mount({
      folderMode: false,
      mainTargetParentPath: null,
      dataCondition: {
        path: 'projects',
        property_conditions: [
          { field_id: 'status-field', operator: 'equals', value: ' ready ' },
          { field_id: 'score-field', operator: 'equals', value: '42' },
          { field_id: '__note_created_at__', operator: 'equals', value: '2026-01-01' },
          { field_id: 'estimate-field', operator: 'gt', value: '5' },
        ],
      },
    });
    await act(async () => { await createMemo(); });
    expect(mocks.setProperties).toHaveBeenCalledWith(
      '/book/projects/untitled.md',
      { status: 'ready', score: 42 },
      { status: 'Text', score: 'Number' },
    );
  });

  it('seeds an empty todo item under the todo filter', async () => {
    await mount({
      folderMode: false, mainTargetParentPath: null, dataCondition: { path: 'projects' }, activeFilter: 'todos',
    });
    await act(async () => { await createMemo(); });
    expect(mocks.writeDocument).toHaveBeenCalledWith(expect.objectContaining({
      filePath: '/book/projects/untitled.md',
      content: '- [ ] Todo item\n',
      expectedContent: '',
    }));
  });

  it('applies a concrete color and keeps the color view', async () => {
    await mount({
      folderMode: false,
      mainTargetParentPath: null,
      dataCondition: { path: 'projects' },
      activeFilter: 'color',
      colorFilter: 'red',
    });
    await act(async () => { await createMemo(); });
    expect(mocks.setProperties).toHaveBeenCalledWith(
      '/book/projects/untitled.md',
      { flowix_colors: ['red'] },
      { flowix_colors: 'Color' },
    );
    expect(mocks.setActiveFilter).not.toHaveBeenCalled();
    const created = mocks.upsertCreatedNote.mock.calls.at(-1)?.[0];
    expect(created?.entry?.colors).toEqual(['red']);
  });

  it('does not invent a color for the any/none color filters', async () => {
    await mount({
      folderMode: false,
      mainTargetParentPath: null,
      dataCondition: { path: 'projects' },
      activeFilter: 'color',
      colorFilter: 'any',
    });
    await act(async () => { await createMemo(); });
    expect(mocks.setProperties).not.toHaveBeenCalled();
    expect(mocks.setActiveFilter).toHaveBeenCalledWith('all');
  });

  it('keeps the body untouched when no filter needs defaults', async () => {
    await mount({ folderMode: false, mainTargetParentPath: null, dataCondition: { path: 'projects' } });
    await act(async () => { await createMemo(); });
    expect(mocks.setProperties).not.toHaveBeenCalled();
    expect(mocks.writeDocument).not.toHaveBeenCalled();
  });
});
