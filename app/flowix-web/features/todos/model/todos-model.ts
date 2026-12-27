import type { TodoItem, TodoPriority } from '@platform/tauri/client';

/** Which slice of the list is on screen. `tagId` narrows the active view. */
export type TodosFilter = { kind: 'active'; tagId: string | null } | { kind: 'archived' };

export const ALL_ACTIVE_TODOS: TodosFilter = { kind: 'active', tagId: null };

export interface VisibleTodos {
  /** Uncompleted items, newest first. */
  active: TodoItem[];
  /** Completed items, most recently completed first. */
  completed: TodoItem[];
}

/**
 * Partitions the stored todos for the list pane. Archived items only appear in
 * the archive view; completed items stay in their own section until archived.
 */
export function selectVisibleTodos(todos: TodoItem[], filter: TodosFilter): VisibleTodos {
  const visible = todos.filter((todo) => {
    if (filter.kind === 'archived') return todo.archivedAt !== null;
    if (todo.archivedAt !== null) return false;
    return filter.tagId === null || todo.tagIds.includes(filter.tagId);
  });
  // Pinned tasks stay on top of the open list; inside each group newest first.
  const active = visible
    .filter((todo) => !todo.completed)
    .sort((left, right) => (
      Number(right.pinned) - Number(left.pinned) || right.createdAt - left.createdAt
    ));
  const completed = visible
    .filter((todo) => todo.completed)
    .sort((left, right) => (right.completedAt ?? 0) - (left.completedAt ?? 0) || right.createdAt - left.createdAt);
  return { active, completed };
}

/** Local calendar date (`YYYY-MM-DD`) offset by whole days from today. */
export function localDateWithOffset(days: number, base: Date = new Date()): string {
  const date = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Flag tint for each priority level; `none` draws an outline only. */
export const TODO_PRIORITY_FLAG_CLASS: Record<Exclude<TodoPriority, 'none'>, string> = {
  high: 'text-[#d94841]',
  medium: 'text-[#e0a43a]',
  low: 'text-[#4c8df6]',
};

/** Number shown next to the list title: open tasks in the current view. */
export function countForFilter(todos: TodoItem[], filter: TodosFilter): number {
  if (filter.kind === 'archived') return todos.filter((todo) => todo.archivedAt !== null).length;
  return todos.filter((todo) => (
    todo.archivedAt === null
    && !todo.completed
    && (filter.tagId === null || todo.tagIds.includes(filter.tagId))
  )).length;
}

function formatLocale(language: string): string {
  return language === 'en-US' ? 'en-US' : 'zh-CN';
}

/** Formats a calendar day: `12月27日` / `2025年12月15日` in Chinese; the year only when it differs. */
function formatItemDate(date: Date, language: string, includeYear: boolean): string {
  if (formatLocale(language) === 'en-US') {
    return new Intl.DateTimeFormat('en-US', {
      ...(includeYear ? { year: 'numeric' as const } : {}),
      month: 'short',
      day: 'numeric',
    }).format(date);
  }
  const month = date.getMonth() + 1;
  const day = date.getDate();
  return includeYear
    ? `${date.getFullYear()}年${month}月${day}日`
    : `${month}月${day}日`;
}

/** Completion date shown in the completed section; the year appears only when it differs. */
export function formatCompletedDate(timestampMs: number, language: string, now: Date = new Date()): string {
  const date = new Date(timestampMs);
  if (Number.isNaN(date.getTime())) return '';
  return formatItemDate(date, language, date.getFullYear() !== now.getFullYear());
}

/** Short label for a `YYYY-MM-DD` due date; the year appears only when it differs. */
export function formatDueDate(dueDate: string, language: string, now: Date = new Date()): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dueDate);
  if (!match) return dueDate;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(date.getTime())) return dueDate;
  return formatItemDate(date, language, date.getFullYear() !== now.getFullYear());
}

/** Keeps a stable tag order for pills: the todo's own assignment order. */
export function resolveTodoTags(todo: TodoItem, allTags: { id: string; name: string }[]): { id: string; name: string }[] {
  const byId = new Map(allTags.map((tag) => [tag.id, tag]));
  return todo.tagIds.flatMap((tagId) => {
    const tag = byId.get(tagId);
    return tag ? [tag] : [];
  });
}
