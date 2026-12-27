import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TodoItem, TodoTag } from '@platform/tauri/client';
import { useWorkspaceSessionStore } from '@features/workspace/public/session-api';
import { localDateWithOffset } from '../model/todos-model';
import { TodosSurface, type TodosSurfaceProps } from './todos-surface';

const mocks = vi.hoisted(() => ({
  open: vi.fn().mockResolvedValue({ status: "opened" }),
  list: vi.fn(),
  subscribe: vi.fn((_listener: (notice: { path: string }) => void) => () => {}),
  read: vi.fn().mockResolvedValue('---\n已完成: true\n---\n# 写周报'),
  accept: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  setCompleted: vi.fn(),
  setArchived: vi.fn(),
  setPriority: vi.fn(),
  setPinned: vi.fn(),
  remove: vi.fn(),
  createTag: vi.fn(),
  deleteTag: vi.fn(),
  setTags: vi.fn(),
  reportPresentation: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock('@features/memo/public/notebook-api', () => ({ getNotebookById: () => ({ path: '/notes' }) }));
vi.mock('@features/workspace/public/open-surface-api', () => ({ openSurfaceAtPosition: mocks.open }));
vi.mock('@features/document/public/workspace-api', async (importOriginal) => ({
  ...await importOriginal<typeof import('@features/document/public/workspace-api')>(),
  hasLiveUnsavedDocumentAtPath: () => false,
  subscribeWorkspaceDocumentSaves: mocks.subscribe,
  acceptBackgroundDocumentContent: mocks.accept,
}));
vi.mock('@platform/tauri/client', () => ({
  externalDocuments: { read: mocks.read },
  todos: {
    list: mocks.list,
    create: mocks.create,
    update: mocks.update,
    setCompleted: mocks.setCompleted,
    setArchived: mocks.setArchived,
    setPriority: mocks.setPriority,
    setPinned: mocks.setPinned,
    delete: mocks.remove,
    createTag: mocks.createTag,
    deleteTag: mocks.deleteTag,
    setTags: mocks.setTags,
  },
}));
vi.mock('@/lib/toast', () => ({ toast: { error: mocks.toastError, success: mocks.toastSuccess } }));
vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/i18n')>(),
  useI18n: () => ({ t: (key: string) => key, language: 'zh-CN' }),
}));

function todo(overrides: Partial<TodoItem> = {}): TodoItem {
  return {
    id: 'abcdefghijkl',
    title: '写周报',
    note: '',
    completed: false,
    completedAt: null,
    archivedAt: null,
    dueDate: null,
    priority: 'none',
    pinned: false,
    createdAt: 1_000,
    updatedAt: 1_000,
    tagIds: [],
    ...overrides,
  };
}

function tag(overrides: Partial<TodoTag> = {}): TodoTag {
  return { id: 'tag_1', name: '工作', createdAt: 10, ...overrides };
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  useWorkspaceSessionStore.getState().reset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = '';
});

async function settle() {
  await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
}

async function renderSurface(notebookId = 'nb_1') {
  const context = { host: 'column-1', reportPresentation: mocks.reportPresentation } as unknown as TodosSurfaceProps['context'];
  await act(async () => { root.render(<TodosSurface notebookId={notebookId} context={context} />); });
  await settle();
}

function inputByLabel(label: string): HTMLInputElement {
  const found = document.body.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!found) throw new Error(`missing input ${label}`);
  return found;
}

function buttonByLabel(label: string): HTMLButtonElement {
  const found = document.body.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!found) throw new Error(`missing button ${label}`);
  return found;
}

function buttonByText(text: string): HTMLButtonElement {
  const found = Array.from(document.body.querySelectorAll('button')).find((button) => button.textContent?.trim() === text);
  if (!found) throw new Error(`missing button text ${text}`);
  return found;
}

function rowByTitle(title: string): HTMLButtonElement {
  const found = Array.from(document.body.querySelectorAll<HTMLButtonElement>('li button'))
    .find((button) => button.querySelector('span')?.textContent === title);
  if (!found) throw new Error(`missing todo row ${title}`);
  return found;
}

function moreButtonFor(title: string): HTMLButtonElement {
  const row = rowByTitle(title).closest('li');
  const button = row?.querySelector<HTMLButtonElement>('button[aria-label="memo.fileTree.moreActions"]');
  if (!button) throw new Error(`missing more button for ${title}`);
  return button;
}

async function click(element: Element) {
  await act(async () => { (element as HTMLElement).click(); });
  await settle();
}

async function typeInto(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submitForm(form: HTMLFormElement) {
  await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  await settle();
}

it('keeps all task titles editable in a single centered list', async () => {
  mocks.list.mockResolvedValue({
    todos: [
      todo(),
      todo({ id: 'todo_done', title: '已完成的事', completed: true, completedAt: new Date(2026, 11, 27, 10).getTime() }),
    ],
    tags: [],
  });

  await renderSurface();

  expect(mocks.list).toHaveBeenCalledWith('nb_1');
  expect(mocks.reportPresentation).toHaveBeenCalledWith(expect.objectContaining({ title: 'todos.title' }));
  expect(rowByTitle('写周报')).toBeTruthy();
  expect(rowByTitle('已完成的事')).toBeTruthy();
  // Default view is the list only: nothing is selected and the detail column is absent.
  expect(host.querySelector('[aria-label="todos.detail.label"]')).toBeNull();
  expect(host.querySelector('[aria-label="todos.completed.label"]')).not.toBeNull();

  await click(rowByTitle('写周报'));
  expect(mocks.open).toHaveBeenCalledWith(expect.objectContaining({
    index: 1, target: expect.objectContaining({
      kind: 'file-browser', notebookId: 'nb_1', activeFilePath: '/notes/.flowx/todos/abcdefghijkl.md',
    }),
  }));
  expect(host.querySelector('aside')?.className).toContain('max-w-[600px]');
  expect(host.querySelector('[aria-label="todos.detail.label"]')).toBeNull();
});

it('creates a todo from the add input and clears it after success', async () => {
  mocks.list.mockResolvedValue({ todos: [], tags: [] });
  mocks.create.mockResolvedValue(todo({ id: 'todo_new', title: '新任务' }));

  await renderSurface();
  expect(host.textContent).toContain('todos.empty');

  const addInput = inputByLabel('todos.addPlaceholder');
  await typeInto(addInput, '  新任务  ');
  await submitForm(addInput.closest('form')!);

  expect(mocks.create).toHaveBeenCalledWith('nb_1', '新任务');
  expect(addInput.value).toBe('');
  expect(rowByTitle('新任务')).toBeTruthy();
  expect(host.querySelector('li input')).toBeNull();

  await typeInto(addInput, '   ');
  await submitForm(addInput.closest('form')!);
  expect(mocks.create).toHaveBeenCalledTimes(1);
});

it('completes a todo through the checkbox and moves it into the completed section', async () => {
  mocks.list.mockResolvedValue({ todos: [todo()], tags: [] });
  mocks.setCompleted.mockResolvedValue(todo({ completed: true, completedAt: 5_000, updatedAt: 5_000 }));

  await renderSurface();
  const checkbox = host.querySelector<HTMLButtonElement>('[role="checkbox"][aria-label="todos.actions.markComplete"]');
  if (!checkbox) throw new Error('missing complete checkbox');
  await click(checkbox);

  expect(mocks.setCompleted).toHaveBeenCalledWith('nb_1', 'abcdefghijkl', true);
  expect(mocks.accept).toHaveBeenCalledWith('/notes/.flowx/todos/abcdefghijkl.md', expect.stringContaining('已完成: true'));
  const completedSection = host.querySelector('[aria-label="todos.completed.label"]')!;
  expect(completedSection.contains(rowByTitle('写周报'))).toBe(true);
  expect(host.querySelector('[aria-label="todos.list.label"]')).toBeNull();
});

it('saves inline title edits on blur', async () => {
  mocks.list.mockResolvedValue({ todos: [todo()], tags: [] });
  mocks.update.mockResolvedValueOnce(todo({ title: '新标题', updatedAt: 2_000 }));

  await renderSurface();
  await click(rowByTitle('写周报'));
  await click(rowByTitle('写周报'));
  const titleInput = inputByLabel('todos.detail.titleLabel');
  await typeInto(titleInput, '新标题');
  await act(async () => {
    titleInput.focus();
    titleInput.blur();
  });
  await settle();
  expect(mocks.update).toHaveBeenCalledExactlyOnceWith('nb_1', 'abcdefghijkl', { title: '新标题' });
});

it('creates a tag, attaches it to the selected todo, filters by it and deletes it', async () => {
  mocks.list.mockResolvedValue({ todos: [todo()], tags: [] });
  mocks.createTag.mockResolvedValue(tag());
  mocks.setTags.mockResolvedValue(todo({ tagIds: ['tag_1'] }));
  mocks.deleteTag.mockResolvedValue(undefined);

  await renderSurface();
  await click(buttonByLabel('memo.fileTree.moreActions'));

  await click(buttonByText('todos.menu.tags'));
  expect(document.body.querySelector('[role="dialog"][aria-label="todos.tags.manage"]')).not.toBeNull();

  // Adding a tag from the item's tag submenu opens the same modal dialog as the view menu.
  await click(buttonByText('todos.tags.add'));
  expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain('todos.groups.dialogTitle');
  const createInput = inputByLabel('todos.groups.placeholder');
  await typeInto(createInput, '工作');
  await submitForm(createInput.closest('form')!);

  expect(mocks.createTag).toHaveBeenCalledWith('nb_1', '工作');
  expect(mocks.setTags).toHaveBeenCalledWith('nb_1', 'abcdefghijkl', ['tag_1']);
  // The new tag shows as a pill on the row and as a filter entry in the view menu.
  expect(rowByTitle('写周报').textContent).toContain('工作');
  await click(buttonByLabel('todos.toolbar.more'));
  await click(buttonByText('工作'));
  expect(host.querySelector('[aria-label="todos.list.label"]')?.textContent).toContain('写周报');

  // Deleting the tag from the picker removes it from the todo and the filter falls back to All.
  await click(moreButtonFor('写周报'));
  const tagsItem = Array.from(document.body.querySelectorAll('button'))
    .find((button) => button.textContent?.trim().startsWith('todos.menu.tags'));
  if (!tagsItem) throw new Error('missing tags menu item');
  await click(tagsItem);
  await click(buttonByLabel('todos.tags.deleteTag'));
  expect(mocks.deleteTag).toHaveBeenCalledWith('nb_1', 'tag_1');
  expect(host.textContent).not.toContain('工作');
  expect(document.body.querySelector('[role="dialog"][aria-label="todos.tags.manage"]')?.textContent).toContain('todos.tags.empty');
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await click(buttonByLabel('todos.toolbar.more'));
  expect(buttonByText('todos.filters.all').getAttribute('aria-checked')).toBe('true');
});

it('opens a dropdown menu to give up, restore and delete a todo with confirmation', async () => {
  mocks.list.mockResolvedValue({ todos: [todo()], tags: [] });
  mocks.setArchived
    .mockResolvedValueOnce(todo({ archivedAt: 9_000 }))
    .mockResolvedValueOnce(todo({ archivedAt: null }));
  mocks.remove.mockResolvedValue(undefined);

  await renderSurface();
  await click(buttonByLabel('memo.fileTree.moreActions'));
  expect(document.body.querySelector('[role="menu"]')).not.toBeNull();

  await click(buttonByText('todos.menu.giveUp'));
  expect(mocks.setArchived).toHaveBeenNthCalledWith(1, 'nb_1', 'abcdefghijkl', true);
  expect(host.textContent).toContain('todos.empty');
  expect(document.body.querySelector('[role="menu"]')).toBeNull();

  // Archived filter entry carries the count and lists the archived todo.
  await click(buttonByLabel('todos.toolbar.more'));
  await click(buttonByText('todos.filters.archived 1'));
  expect(rowByTitle('写周报')).toBeTruthy();
  await click(buttonByLabel('memo.fileTree.moreActions'));
  expect(buttonByText('todos.menu.restore')).toBeTruthy();

  await click(buttonByText('todos.menu.restore'));
  expect(mocks.setArchived).toHaveBeenNthCalledWith(2, 'nb_1', 'abcdefghijkl', false);
  expect(host.textContent).toContain('todos.emptyArchived');

  // Back to the active view, delete requires a confirmation step.
  await click(buttonByLabel('todos.toolbar.more'));
  await click(buttonByText('todos.filters.all'));
  await click(buttonByLabel('memo.fileTree.moreActions'));
  await click(buttonByText('todos.menu.delete'));
  expect(mocks.remove).not.toHaveBeenCalled();
  expect(document.body.querySelector('[role="alertdialog"]')?.textContent).toContain('todos.detail.deleteConfirm');
  await click(buttonByText('todos.actions.cancel'));
  expect(mocks.remove).not.toHaveBeenCalled();
  await click(buttonByText('todos.menu.delete'));
  await click(buttonByText('todos.actions.confirmDelete'));

  expect(mocks.remove).toHaveBeenCalledWith('nb_1', 'abcdefghijkl');
  expect(host.querySelector('li input')).toBeNull();
  expect(host.textContent).toContain('todos.empty');
});

it('edits in place, respects IME, cancels on Escape and rejects blank titles', async () => {
  mocks.list.mockResolvedValue({ todos: [todo()], tags: [] });
  mocks.update.mockResolvedValueOnce(todo({ title: '新标题' }));
  await renderSurface();
  await click(rowByTitle('写周报'));
  await click(rowByTitle('写周报'));
  let input = inputByLabel('todos.detail.titleLabel');
  const press = async (key: string, isComposing = false) => {
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key, isComposing }));
    });
  };
  input.focus();
  await typeInto(input, '输入中');
  await press('Enter', true);
  expect(document.activeElement).toBe(input);
  await press('Escape');
  expect(rowByTitle('写周报')).toBeTruthy();
  await click(rowByTitle('写周报'));
  input = inputByLabel('todos.detail.titleLabel');
  input.focus();
  await typeInto(input, '   ');
  await press('Enter');
  expect(rowByTitle('写周报')).toBeTruthy();
  await click(rowByTitle('写周报'));
  input = inputByLabel('todos.detail.titleLabel');
  expect(mocks.update).not.toHaveBeenCalled();
  input.focus();
  await typeInto(input, '  新标题 ');
  await press('Enter');
  expect(mocks.update).toHaveBeenCalledExactlyOnceWith('nb_1', 'abcdefghijkl', { title: '新标题' });
  expect(rowByTitle('新标题')).toBeTruthy();
  expect(mocks.open).toHaveBeenCalledTimes(1);
  expect(host.querySelector('[role="separator"]')).toBeNull();
});

it('shows an error state and retries loading', async () => {
  mocks.list.mockRejectedValueOnce(new Error('disk unavailable'));
  await renderSurface();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('todos.loadFailed');

  mocks.list.mockResolvedValueOnce({ todos: [todo()], tags: [] });
  await click(buttonByText('todos.retry'));
  expect(rowByTitle('写周报')).toBeTruthy();
});

it('keeps the previous snapshot and reports the failure when an action fails', async () => {
  mocks.list.mockResolvedValue({ todos: [todo()], tags: [] });
  mocks.setCompleted.mockRejectedValue(new Error('busy'));

  await renderSurface();
  const checkbox = host.querySelector<HTMLButtonElement>('[role="checkbox"][aria-label="todos.actions.markComplete"]');
  if (!checkbox) throw new Error('missing complete checkbox');
  await click(checkbox);

  expect(mocks.toastError).toHaveBeenCalledWith('todos.error.actionFailed');
  expect(rowByTitle('写周报')).toBeTruthy();
});

it('keeps a delayed create in its original notebook after the surface switches', async () => {
  let finishCreate!: (item: TodoItem) => void;
  mocks.create.mockReturnValueOnce(new Promise((resolve) => { finishCreate = resolve; }));
  mocks.list.mockImplementation(async (id: string) => ({
    todos: id === 'nb_1' ? [] : [todo({ id: 'todo_b', title: 'B 的任务' })],
    tags: [],
  }));
  const context = { host: 'column-1', reportPresentation: mocks.reportPresentation } as unknown as TodosSurfaceProps['context'];
  const renderPair = async (current: string) => {
    await act(async () => root.render(<>
      <section id="current"><TodosSurface notebookId={current} context={context} /></section>
      <section id="original"><TodosSurface notebookId="nb_1" context={context} /></section>
    </>));
  };

  await renderPair('nb_1');
  const input = inputByLabel('todos.addPlaceholder');
  await typeInto(input, 'A 的任务');
  await submitForm(input.closest('form')!);
  expect(mocks.create).toHaveBeenCalledWith('nb_1', 'A 的任务');

  await renderPair('nb_2');
  await act(async () => finishCreate(todo({ id: 'todo_a', title: 'A 的任务' })));
  expect(rowByTitle('A 的任务').closest('section')?.id).toBe('original');
  expect(rowByTitle('B 的任务').closest('section')?.id).toBe('current');
  expect(host.querySelector('#current')?.textContent).not.toContain('A 的任务');
});

it('does not report a failed edit from a notebook that is no longer open', async () => {
  let rejectEdit!: (error: Error) => void;
  mocks.list.mockResolvedValue({ todos: [todo()], tags: [] });
  mocks.setCompleted.mockReturnValueOnce(new Promise((_, reject) => { rejectEdit = reject; }));
  await renderSurface();
  const checkbox = host.querySelector('[role="checkbox"][aria-label="todos.actions.markComplete"]')!;
  await click(checkbox);
  await renderSurface('nb_2');
  await act(async () => rejectEdit(new Error('old notebook edit failed')));
  expect(mocks.toastError).not.toHaveBeenCalled();
  expect(rowByTitle('写周报')).toBeTruthy();
});

it('refreshes only for saved Markdown tasks belonging to the current notebook', async () => {
  mocks.list.mockResolvedValueOnce({ todos: [todo()], tags: [] })
    .mockResolvedValueOnce({ todos: [todo({ title: '来自文档' })], tags: [] });
  await renderSurface();
  const notify = mocks.subscribe.mock.calls.at(-1)![0];
  await act(async () => notify({ path: '/other/.flowx/todos/abcdefghijkl.md' }));
  expect(mocks.list).toHaveBeenCalledTimes(1);
  await act(async () => notify({ path: '/notes/.flowx/todos/abcdefghijkl.md' }));
  expect(rowByTitle('来自文档')).toBeTruthy();
});

it('moves selection between groups and edits the selected row without reopening Markdown', async () => {
  mocks.list.mockResolvedValue({ todos: [
    todo(), todo({ id: '123456789abc', title: '已完成任务', completed: true }),
  ], tags: [] });
  await renderSurface();
  await click(rowByTitle('写周报'));
  expect(rowByTitle('写周报').getAttribute('aria-current')).toBe('true');
  expect(host.querySelector('li input')).toBeNull();
  await click(rowByTitle('已完成任务'));
  expect(rowByTitle('写周报').hasAttribute('aria-current')).toBe(false);
  expect(rowByTitle('已完成任务').getAttribute('aria-current')).toBe('true');
  await click(rowByTitle('已完成任务'));
  expect(document.activeElement).toBe(inputByLabel('todos.detail.titleLabel'));
  expect(inputByLabel('todos.detail.titleLabel').value).toBe('已完成任务');
  expect(mocks.open).toHaveBeenCalledTimes(2);
  expect(host.querySelector('button[aria-label="todos.actions.editTitle"]')).toBeNull();
});

it('edits the already open Markdown task after remounting in swapped columns', async () => {
  mocks.list.mockResolvedValue({ todos: [todo()], tags: [] });
  const store = useWorkspaceSessionStore.getState();
  store.swapColumnContents();
  store.setBrowserLayout({ visible: true });
  store.commitTarget('column-1', { kind: 'external', transitionId: null, path: '/notes/.flowx/todos/abcdefghijkl.md', scopePath: '/notes' });
  const context = { host: 'column-2', reportPresentation: mocks.reportPresentation } as unknown as TodosSurfaceProps['context'];
  await act(async () => root.render(<TodosSurface notebookId="nb_1" context={context} />));
  await settle();
  expect(rowByTitle('写周报').getAttribute('aria-current')).toBe('true');
  await click(rowByTitle('写周报'));
  expect(document.activeElement).toBe(inputByLabel('todos.detail.titleLabel'));
  expect(mocks.open).not.toHaveBeenCalled();
});


it('applies quick due dates, a custom date, priority and pin from the more menu', async () => {
  mocks.list.mockResolvedValue({ todos: [todo()], tags: [] });
  mocks.update.mockImplementation(async (_notebookId: string, _id: string, patch: { dueDate?: string }) => (
    todo({ dueDate: patch.dueDate || null })
  ));
  mocks.setPriority.mockImplementation(async (_notebookId: string, _id: string, priority: TodoItem['priority']) => (
    todo({ priority })
  ));
  mocks.setPinned.mockResolvedValue(todo({ pinned: true }));

  await renderSurface();
  await click(moreButtonFor('写周报'));

  await click(buttonByLabel('todos.menu.tomorrow'));
  expect(mocks.update).toHaveBeenCalledWith('nb_1', 'abcdefghijkl', { dueDate: localDateWithOffset(1) });

  // The menu stays open so several settings can be applied in one pass.
  expect(document.body.querySelector('[role="menu"]')).not.toBeNull();
  await click(buttonByLabel('todos.menu.priority.high'));
  expect(mocks.setPriority).toHaveBeenCalledWith('nb_1', 'abcdefghijkl', 'high');

  await click(buttonByLabel('todos.menu.pickDate'));
  const calendarDay = document.body.querySelector<HTMLButtonElement>('button[data-date="2026-12-31"]');
  if (!calendarDay) throw new Error('missing editor date picker day');
  await click(calendarDay);
  expect(mocks.update).toHaveBeenCalledWith('nb_1', 'abcdefghijkl', { dueDate: '2026-12-31' });

  await click(buttonByLabel('todos.menu.clearDate'));
  expect(mocks.update).toHaveBeenLastCalledWith('nb_1', 'abcdefghijkl', { dueDate: '' });

  await click(buttonByText('todos.menu.pin'));
  expect(mocks.setPinned).toHaveBeenCalledWith('nb_1', 'abcdefghijkl', true);
  expect(document.body.querySelector('[role="menu"]')).toBeNull();
});

it('duplicates a todo with its fields and copies its deep link from the menu', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
  const copyTitle = `写周报${'todos.menu.duplicateSuffix'}`;
  const original = todo({
    title: '写周报',
    note: '备注',
    dueDate: '2026-12-31',
    priority: 'high',
    tagIds: ['tag_1'],
  });
  mocks.list.mockResolvedValue({ todos: [original], tags: [tag()] });
  mocks.create.mockResolvedValue(todo({ id: 'todo_copy_12', title: copyTitle }));
  mocks.update.mockResolvedValue(todo({ id: 'todo_copy_12', title: copyTitle, note: '备注', dueDate: '2026-12-31' }));
  mocks.setPriority.mockResolvedValue(todo({ id: 'todo_copy_12', title: copyTitle, priority: 'high' }));
  mocks.setTags.mockResolvedValue(todo({ id: 'todo_copy_12', title: copyTitle, tagIds: ['tag_1'] }));

  await renderSurface();
  await click(moreButtonFor('写周报'));
  await click(buttonByText('todos.menu.duplicate'));

  expect(mocks.create).toHaveBeenCalledWith('nb_1', copyTitle);
  expect(mocks.update).toHaveBeenCalledWith('nb_1', 'todo_copy_12', { note: '备注', dueDate: '2026-12-31' });
  expect(mocks.setPriority).toHaveBeenCalledWith('nb_1', 'todo_copy_12', 'high');
  expect(mocks.setTags).toHaveBeenCalledWith('nb_1', 'todo_copy_12', ['tag_1']);

  await click(moreButtonFor('写周报'));
  await click(buttonByText('todos.menu.copyLink'));
  expect(writeText).toHaveBeenCalledWith('flowix://open?notebookId=nb_1&f=.flowx%2Ftodos%2Fabcdefghijkl.md');
  expect(mocks.toastSuccess).toHaveBeenCalledWith('todos.menu.linkCopied');
});

it('switches views, hides completed items, toggles details and manages groups from the view menu', async () => {
  mocks.list.mockResolvedValue({
    todos: [
      todo({ note: '带备注的任务', dueDate: '2026-12-31', tagIds: ['tag_1'] }),
      todo({ id: 'todo_done', title: '已完成的事', completed: true, completedAt: new Date(2026, 11, 27, 10).getTime() }),
    ],
    tags: [tag()],
  });
  mocks.createTag.mockResolvedValue(tag({ id: 'tag_2', name: '重点' }));

  await renderSurface();

  // The view switcher entry is hidden; the menu starts with the list options.
  await click(buttonByLabel('todos.toolbar.more'));
  expect(document.body.querySelector('[aria-label="todos.view.label"]')).toBeNull();
  expect(document.body.querySelector('[aria-label="todos.view.board"]')).toBeNull();
  expect(host.querySelector('[aria-label="todos.completed.label"]')).not.toBeNull();
  await click(buttonByText('todos.view.hideCompleted'));
  expect(host.querySelector('[aria-label="todos.completed.label"]')).toBeNull();

  // Show details exposes the note, display settings can hide it again.
  await click(buttonByLabel('todos.toolbar.more'));
  await click(buttonByText('todos.view.showDetails'));
  expect(rowByTitle('写周报').textContent).toContain('带备注的任务');
  await click(buttonByLabel('todos.toolbar.more'));
  await click(buttonByText('todos.view.settings'));
  expect(document.body.querySelector('[role="dialog"][aria-label="todos.settings.title"]')).not.toBeNull();
  await click(buttonByText('todos.settings.note'));
  expect(rowByTitle('写周报').textContent).not.toContain('带备注的任务');

  // Add tag: opens a modal dialog (like the new-table dialog) and creates a tag section.
  await click(buttonByLabel('todos.menu.back'));
  await click(buttonByText('todos.view.addGroup'));
  expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain('todos.groups.dialogTitle');
  const groupInput = inputByLabel('todos.groups.placeholder');
  await typeInto(groupInput, '重点');
  await submitForm(groupInput.closest('form')!);
  expect(mocks.createTag).toHaveBeenCalledWith('nb_1', '重点');
  expect(host.querySelector('section[aria-label="重点"]')).not.toBeNull();
});
