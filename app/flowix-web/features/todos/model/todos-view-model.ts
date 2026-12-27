import type { TodoItem, TodoTag } from '@platform/tauri/client';

/** How the todo list is laid out. */
export type TodosViewMode = 'list' | 'board' | 'timeline';

/** Which metadata fields are visible on a row/card. */
export interface TodoDetailSettings {
  tags: boolean;
  dueDate: boolean;
  priority: boolean;
  note: boolean;
}

/** Per-notebook todo view preferences, persisted locally. */
export interface TodosViewPrefs {
  view: TodosViewMode;
  hideCompleted: boolean;
  showDetails: boolean;
  details: TodoDetailSettings;
  /** Tag ids used as groups; ordered as the user added them. */
  groupTagIds: string[];
}

export const DEFAULT_TODOS_VIEW_PREFS: TodosViewPrefs = {
  view: 'list',
  hideCompleted: false,
  showDetails: false,
  details: { tags: true, dueDate: true, priority: true, note: true },
  groupTagIds: [],
};

const STORAGE_PREFIX = 'flowix.todos.view-prefs.v1.';

function storageKey(notebookId: string): string {
  return `${STORAGE_PREFIX}${notebookId}`;
}

/** Reads persisted prefs, falling back to defaults on missing/corrupt data. */
export function loadTodosViewPrefs(notebookId: string, storage: Pick<Storage, 'getItem'> | null = typeof window === 'undefined' ? null : window.localStorage): TodosViewPrefs {
  if (!storage) return { ...DEFAULT_TODOS_VIEW_PREFS, details: { ...DEFAULT_TODOS_VIEW_PREFS.details }, groupTagIds: [] };
  try {
    const raw = storage.getItem(storageKey(notebookId));
    if (!raw) return { ...DEFAULT_TODOS_VIEW_PREFS, details: { ...DEFAULT_TODOS_VIEW_PREFS.details }, groupTagIds: [] };
    const parsed = JSON.parse(raw) as Partial<TodosViewPrefs> | null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_TODOS_VIEW_PREFS, details: { ...DEFAULT_TODOS_VIEW_PREFS.details }, groupTagIds: [] };
    const details = (parsed.details ?? {}) as Partial<TodoDetailSettings>;
    return {
      // The view switcher entry is hidden in the list menu; always resume in list view.
      view: DEFAULT_TODOS_VIEW_PREFS.view,
      hideCompleted: parsed.hideCompleted === true,
      showDetails: parsed.showDetails === true,
      details: {
        tags: details.tags !== false,
        dueDate: details.dueDate !== false,
        priority: details.priority !== false,
        note: details.note !== false,
      },
      groupTagIds: Array.isArray(parsed.groupTagIds)
        ? parsed.groupTagIds.filter((id): id is string => typeof id === 'string')
        : [],
    };
  } catch {
    return { ...DEFAULT_TODOS_VIEW_PREFS, details: { ...DEFAULT_TODOS_VIEW_PREFS.details }, groupTagIds: [] };
  }
}

/** Persists prefs; storage failures (private mode, quota) are ignored. */
export function saveTodosViewPrefs(notebookId: string, prefs: TodosViewPrefs, storage: Pick<Storage, 'setItem'> | null = typeof window === 'undefined' ? null : window.localStorage): void {
  if (!storage) return;
  try {
    storage.setItem(storageKey(notebookId), JSON.stringify(prefs));
  } catch {
    // A full or disabled localStorage must not block changing the view.
  }
}

/** Existing tags that are currently configured as groups, in user order. */
export function resolveGroupTags(groupTagIds: string[], tags: TodoTag[]): TodoTag[] {
  const byId = new Map(tags.map((tag) => [tag.id, tag]));
  return groupTagIds.flatMap((id) => {
    const tag = byId.get(id);
    return tag ? [tag] : [];
  });
}

export interface TodoBoardColumn {
  id: string;
  /** Built-in bucket label key; absent when the column is a tag group. */
  labelKey?: 'todos.board.overdue' | 'todos.board.today' | 'todos.board.upcoming' | 'todos.board.noDate' | 'todos.board.ungrouped';
  tag?: TodoTag;
  items: TodoItem[];
}

/**
 * Board columns. When groups exist, one column per group tag plus an
 * "ungrouped" column (each task lands in its first matching group). With no
 * groups configured, fall back to due-date lanes so the board is still useful.
 */
export function buildBoardColumns(
  active: TodoItem[],
  groupTagIds: string[],
  tags: TodoTag[],
  today: string,
): TodoBoardColumn[] {
  const groups = resolveGroupTags(groupTagIds, tags);
  if (groups.length === 0) {
    const overdue: TodoItem[] = [];
    const dueToday: TodoItem[] = [];
    const upcoming: TodoItem[] = [];
    const noDate: TodoItem[] = [];
    for (const todo of active) {
      if (!todo.dueDate) noDate.push(todo);
      else if (todo.dueDate < today) overdue.push(todo);
      else if (todo.dueDate === today) dueToday.push(todo);
      else upcoming.push(todo);
    }
    return [
      { id: 'overdue', labelKey: 'todos.board.overdue', items: overdue },
      { id: 'today', labelKey: 'todos.board.today', items: dueToday },
      { id: 'upcoming', labelKey: 'todos.board.upcoming', items: upcoming },
      { id: 'noDate', labelKey: 'todos.board.noDate', items: noDate },
    ];
  }
  const buckets = new Map<string, TodoItem[]>(groups.map((tag) => [tag.id, []]));
  const ungrouped: TodoItem[] = [];
  for (const todo of active) {
    const group = groups.find((tag) => todo.tagIds.includes(tag.id));
    if (group) buckets.get(group.id)!.push(todo);
    else ungrouped.push(todo);
  }
  return [
    ...groups.map((tag) => ({ id: tag.id, tag, items: buckets.get(tag.id)! })),
    { id: 'ungrouped', labelKey: 'todos.board.ungrouped' as const, items: ungrouped },
  ];
}

export interface TodoTimelineBucket {
  key: string;
  /** `YYYY-MM-DD`, or null for tasks without a due date. */
  dueDate: string | null;
  items: TodoItem[];
}

/** Active tasks grouped by due date, earliest first; undated tasks last. */
export function buildTimelineBuckets(active: TodoItem[]): TodoTimelineBucket[] {
  const dated = active.filter((todo) => todo.dueDate).sort((left, right) => (
    (left.dueDate ?? '').localeCompare(right.dueDate ?? '')
  ));
  const buckets = new Map<string, TodoItem[]>();
  for (const todo of dated) {
    const key = todo.dueDate!;
    const bucket = buckets.get(key);
    if (bucket) bucket.push(todo);
    else buckets.set(key, [todo]);
  }
  const result: TodoTimelineBucket[] = [...buckets.entries()].map(([dueDate, items]) => ({
    key: dueDate,
    dueDate,
    items,
  }));
  const undated = active.filter((todo) => !todo.dueDate);
  if (undated.length > 0) result.push({ key: 'no-date', dueDate: null, items: undated });
  return result;
}
