import { expect, it } from 'vitest';
import type { TodoItem } from '@platform/tauri/client';
import {
  ALL_ACTIVE_TODOS,
  countForFilter,
  formatCompletedDate,
  formatDueDate,
  localDateWithOffset,
  resolveTodoTags,
  selectVisibleTodos,
} from './todos-model';

function todo(overrides: Partial<TodoItem> = {}): TodoItem {
  return {
    id: 'todo_1',
    title: '任务',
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

it('splits active and completed items and drops archived ones from the active view', () => {
  const todos = [
    todo({ id: 'old', createdAt: 100 }),
    todo({ id: 'new', createdAt: 300 }),
    todo({ id: 'done-old', completed: true, completedAt: 200 }),
    todo({ id: 'done-new', completed: true, completedAt: 400 }),
    todo({ id: 'archived', archivedAt: 500 }),
  ];
  const visible = selectVisibleTodos(todos, ALL_ACTIVE_TODOS);
  expect(visible.active.map((item) => item.id)).toEqual(['new', 'old']);
  expect(visible.completed.map((item) => item.id)).toEqual(['done-new', 'done-old']);
});

it('narrows the active view by tag and shows only archived items in the archive view', () => {
  const todos = [
    todo({ id: 'tagged', tagIds: ['tag_work'] }),
    todo({ id: 'plain' }),
    todo({ id: 'archived-tagged', tagIds: ['tag_work'], archivedAt: 500 }),
    todo({ id: 'archived-done', archivedAt: 500, completed: true, completedAt: 400 }),
  ];
  const byTag = selectVisibleTodos(todos, { kind: 'active', tagId: 'tag_work' });
  expect(byTag.active.map((item) => item.id)).toEqual(['tagged']);
  expect(byTag.completed).toEqual([]);

  const archived = selectVisibleTodos(todos, { kind: 'archived' });
  expect(archived.active.map((item) => item.id)).toEqual(['archived-tagged']);
  expect(archived.completed.map((item) => item.id)).toEqual(['archived-done']);
});

it('counts open tasks for the current filter and archived tasks for the archive view', () => {
  const todos = [
    todo({ id: 'open', tagIds: ['tag_work'] }),
    todo({ id: 'done', completed: true, completedAt: 10 }),
    todo({ id: 'archived', archivedAt: 20 }),
  ];
  expect(countForFilter(todos, ALL_ACTIVE_TODOS)).toBe(1);
  expect(countForFilter(todos, { kind: 'active', tagId: 'tag_work' })).toBe(1);
  expect(countForFilter(todos, { kind: 'active', tagId: 'tag_other' })).toBe(0);
  expect(countForFilter(todos, { kind: 'archived' })).toBe(1);
});

it('formats due dates relative to the current year and keeps the year when it differs', () => {
  const now = new Date(2026, 11, 1);
  expect(formatDueDate('2026-12-27', 'zh-CN', now)).toBe('12月27日');
  expect(formatDueDate('2025-12-27', 'zh-CN', now)).toBe('2025年12月27日');
  expect(formatDueDate('not-a-date', 'zh-CN', now)).toBe('not-a-date');
});

it('formats completion dates without the year in the current year and with it across years', () => {
  const now = new Date(2026, 11, 27);
  expect(formatCompletedDate(new Date(2026, 11, 27, 9, 30).getTime(), 'zh-CN', now)).toBe('12月27日');
  expect(formatCompletedDate(new Date(2025, 11, 15, 9, 30).getTime(), 'zh-CN', now)).toBe('2025年12月15日');
  expect(formatCompletedDate(Number.NaN, 'zh-CN')).toBe('');
});

it('resolves todo tags in assignment order and skips unknown ids', () => {
  const tags = [{ id: 'tag_a', name: '甲' }, { id: 'tag_b', name: '乙' }];
  const resolved = resolveTodoTags(todo({ tagIds: ['tag_b', 'missing', 'tag_a'] }), tags);
  expect(resolved.map((tag) => tag.name)).toEqual(['乙', '甲']);
});


it('keeps pinned open tasks above newer unpinned ones', () => {
  const todos = [
    todo({ id: 'old-pinned', createdAt: 100, pinned: true }),
    todo({ id: 'new', createdAt: 300 }),
    todo({ id: 'mid', createdAt: 200 }),
  ];
  const visible = selectVisibleTodos(todos, ALL_ACTIVE_TODOS);
  expect(visible.active.map((item) => item.id)).toEqual(['old-pinned', 'new', 'mid']);
});

it('formats local calendar dates offset from today', () => {
  const base = new Date(2026, 11, 30, 22, 30);
  expect(localDateWithOffset(0, base)).toBe('2026-12-30');
  expect(localDateWithOffset(1, base)).toBe('2026-12-31');
  expect(localDateWithOffset(2, base)).toBe('2027-01-01');
});
