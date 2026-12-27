import { expect, it } from 'vitest';
import type { TodoItem, TodoTag } from '@platform/tauri/client';
import {
  buildBoardColumns,
  buildTimelineBuckets,
  DEFAULT_TODOS_VIEW_PREFS,
  loadTodosViewPrefs,
  saveTodosViewPrefs,
  type TodosViewPrefs,
} from './todos-view-model';

function todo(overrides: Partial<TodoItem> = {}): TodoItem {
  return {
    id: 'abcdefghijkl',
    title: '任务',
    note: '',
    completed: false,
    completedAt: null,
    archivedAt: null,
    dueDate: null,
    priority: 'none',
    pinned: false,
    createdAt: 1,
    updatedAt: 1,
    tagIds: [],
    ...overrides,
  };
}

function tag(overrides: Partial<TodoTag> = {}): TodoTag {
  return { id: 'tag_1', name: '工作', createdAt: 1, ...overrides };
}

it('round-trips view preferences and ignores corrupt storage', () => {
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
  };
  const prefs: TodosViewPrefs = {
    view: 'board',
    hideCompleted: true,
    showDetails: true,
    details: { tags: false, dueDate: true, priority: false, note: true },
    groupTagIds: ['tag_1'],
  };
  saveTodosViewPrefs('nb_1', prefs, storage);
  // The view switcher entry is hidden, so a previously saved mode resumes in list view.
  expect(loadTodosViewPrefs('nb_1', storage)).toEqual({ ...prefs, view: 'list' });

  store.set('flowix.todos.view-prefs.v1.nb_2', '{broken');
  expect(loadTodosViewPrefs('nb_2', storage)).toEqual(DEFAULT_TODOS_VIEW_PREFS);
  expect(loadTodosViewPrefs('nb_missing', storage)).toEqual(DEFAULT_TODOS_VIEW_PREFS);
});

it('falls back to due-date lanes when no groups are configured', () => {
  const columns = buildBoardColumns(
    [
      todo({ id: 'overdue', dueDate: '2026-12-26' }),
      todo({ id: 'today', dueDate: '2026-12-27' }),
      todo({ id: 'later', dueDate: '2026-12-28' }),
      todo({ id: 'undated' }),
    ],
    [],
    [],
    '2026-12-27',
  );
  expect(columns.map((column) => [column.id, column.items.map((item) => item.id)])).toEqual([
    ['overdue', ['overdue']],
    ['today', ['today']],
    ['upcoming', ['later']],
    ['noDate', ['undated']],
  ]);
});

it('builds group lanes from tags and puts unassigned tasks last', () => {
  const tags = [tag(), tag({ id: 'tag_2', name: '个人' })];
  const columns = buildBoardColumns(
    [
      todo({ id: 'work', tagIds: ['tag_1'] }),
      todo({ id: 'none' }),
      todo({ id: 'personal', tagIds: ['tag_2'] }),
      todo({ id: 'both', tagIds: ['tag_2', 'tag_1'] }),
    ],
    ['tag_1', 'tag_2'],
    tags,
    '2026-12-27',
  );
  expect(columns.map((column) => column.id)).toEqual(['tag_1', 'tag_2', 'ungrouped']);
  expect(columns[0].items.map((item) => item.id)).toEqual(['work', 'both']);
  expect(columns[1].items.map((item) => item.id)).toEqual(['personal']);
  expect(columns[2].items.map((item) => item.id)).toEqual(['none']);
});

it('orders timeline buckets by due date with undated tasks last', () => {
  const buckets = buildTimelineBuckets([
    todo({ id: 'undated' }),
    todo({ id: 'late', dueDate: '2026-12-30' }),
    todo({ id: 'early', dueDate: '2026-12-28' }),
    todo({ id: 'same-day', dueDate: '2026-12-30' }),
  ]);
  expect(buckets.map((bucket) => [bucket.key, bucket.items.map((item) => item.id)])).toEqual([
    ['2026-12-28', ['early']],
    ['2026-12-30', ['late', 'same-day']],
    ['no-date', ['undated']],
  ]);
});
