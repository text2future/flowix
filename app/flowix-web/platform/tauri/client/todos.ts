import { invoke } from '@tauri-apps/api/core';

/** One tag available in a notebook's todo list. */
export interface TodoTag {
  id: string;
  name: string;
  createdAt: number;
}

/** One todo item stored in `<notebook>/.flowx/todos/todos.db`. */
export type TodoPriority = 'none' | 'low' | 'medium' | 'high';

export interface TodoItem {
  id: string;
  title: string;
  note: string;
  completed: boolean;
  completedAt: number | null;
  archivedAt: number | null;
  /** Local calendar date (`YYYY-MM-DD`), or null when no date is set. */
  dueDate: string | null;
  priority: TodoPriority;
  /** Pinned tasks sort above the rest of the open list. */
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
  tagIds: string[];
}

export interface TodosSnapshot {
  todos: TodoItem[];
  tags: TodoTag[];
}

export interface TodoUpdatePatch {
  title?: string;
  note?: string;
  /** Empty string clears the due date. */
  dueDate?: string;
}

export const todos = {
  list: (notebookId: string) => invoke<TodosSnapshot>('todos_list', { notebookId }),
  create: (notebookId: string, title: string) => invoke<TodoItem>('todos_create', { notebookId, title }),
  update: (notebookId: string, id: string, patch: TodoUpdatePatch) =>
    invoke<TodoItem>('todos_update', { notebookId, id, ...patch }),
  setCompleted: (notebookId: string, id: string, completed: boolean) =>
    invoke<TodoItem>('todos_set_completed', { notebookId, id, completed }),
  setArchived: (notebookId: string, id: string, archived: boolean) =>
    invoke<TodoItem>('todos_set_archived', { notebookId, id, archived }),
  setPriority: (notebookId: string, id: string, priority: TodoPriority) =>
    invoke<TodoItem>('todos_set_priority', { notebookId, id, priority }),
  setPinned: (notebookId: string, id: string, pinned: boolean) =>
    invoke<TodoItem>('todos_set_pinned', { notebookId, id, pinned }),
  delete: (notebookId: string, id: string) => invoke<void>('todos_delete', { notebookId, id }),
  createTag: (notebookId: string, name: string) => invoke<TodoTag>('todos_tags_create', { notebookId, name }),
  deleteTag: (notebookId: string, tagId: string) => invoke<void>('todos_tags_delete', { notebookId, tagId }),
  setTags: (notebookId: string, id: string, tagIds: string[]) =>
    invoke<TodoItem>('todos_set_tags', { notebookId, id, tagIds }),
};
