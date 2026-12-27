import { useCallback, useEffect, useRef, useState } from 'react';
import {
  externalDocuments,
  todos as todosApi,
  type TodoItem,
  type TodoPriority,
  type TodoTag,
  type TodoUpdatePatch,
} from '@platform/tauri/client';

import { canonicalPath } from '@/lib/path';
import { subscribeTodoDocumentTitleEdits, todoIdFromPath } from '@shared/lib/todo-document';
import { todoDocumentPath } from '../public/open-todos';
import {
  acceptBackgroundDocumentContent,
  hasLiveUnsavedDocumentAtPath,
  saveWorkspaceTransferSources,
  subscribeWorkspaceDocumentSaves,
} from '@features/document/public/workspace-api';

export type TodosLoadStatus = 'loading' | 'ready' | 'error';

export interface TodosController {
  status: TodosLoadStatus;
  todos: TodoItem[];
  tags: TodoTag[];
  retry: () => void;
  createTodo: (title: string) => Promise<TodoItem | null>;
  updateTodo: (id: string, patch: TodoUpdatePatch) => Promise<TodoItem | null>;
  setCompleted: (id: string, completed: boolean) => Promise<TodoItem | null>;
  setArchived: (id: string, archived: boolean) => Promise<TodoItem | null>;
  setPriority: (id: string, priority: TodoPriority) => Promise<TodoItem | null>;
  setPinned: (id: string, pinned: boolean) => Promise<TodoItem | null>;
  deleteTodo: (id: string) => Promise<boolean>;
  createTag: (name: string) => Promise<TodoTag | null>;
  deleteTag: (tagId: string) => Promise<boolean>;
  setTags: (id: string, tagIds: string[]) => Promise<TodoItem | null>;
}

interface TodosState {
  status: TodosLoadStatus;
  todos: TodoItem[];
  tags: TodoTag[];
}

const INITIAL_STATE: TodosState = { status: 'loading', todos: [], tags: [] };

// A notebook may have more than one mounted list.
type Change = (state: TodosState) => TodosState;
const subscribers = new Map<string, Set<(change: Change) => void>>();

/**
 * Owns the notebook todo snapshot and mirrors every successful command back
 * into local state. Failed commands keep the previous snapshot and hand the
 * error to the caller's reporter; the backend stays the source of truth.
 */
export function useTodos(notebookId: string, onActionError: () => void): TodosController {
  const [state, setState] = useState<TodosState>(INITIAL_STATE);
  const [reloadToken, setReloadToken] = useState(0);
  const activeNotebookId = useRef<string | null>(null);
  const onActionErrorRef = useRef(onActionError);
  onActionErrorRef.current = onActionError;

  useEffect(() => {
    activeNotebookId.current = notebookId;
    let cancelled = false;
    let loading = true;
    const pending: Change[] = [];
    const receive = (change: Change) => {
      if (loading) pending.push(change);
      else setState(change);
    };
    const listeners = subscribers.get(notebookId) ?? new Set<(change: Change) => void>();
    subscribers.set(notebookId, listeners);
    listeners.add(receive);
    setState(INITIAL_STATE);
    todosApi.list(notebookId).then(
      (snapshot) => {
        loading = false;
        if (!cancelled) setState(pending.reduce<TodosState>((state, change) => change(state), { status: 'ready', ...snapshot }));
        pending.length = 0;
      },
      () => {
        loading = false;
        if (!cancelled) setState({ status: 'error', todos: [], tags: [] });
        pending.length = 0;
      },
    );
    return () => {
      cancelled = true;
      activeNotebookId.current = null;
      listeners.delete(receive);
      if (!listeners.size) subscribers.delete(notebookId);
    };
  }, [notebookId, reloadToken]);

  const guard = useCallback(async <T,>(operation: () => Promise<T>): Promise<T | null> => {
    try {
      return await operation();
    } catch {
      if (activeNotebookId.current === notebookId) onActionErrorRef.current();
      return null;
    }
  }, [notebookId]);

  const publish = useCallback((change: Change) => {
    subscribers.get(notebookId)?.forEach((receive) => receive(change));
  }, [notebookId]);

  // A native editor save can change the note and frontmatter together, and an
  // in-editor task title edit updates the task row through the same backend.
  useEffect(() => {
    let generation = 0;
    const reload = () => {
      const request = ++generation;
      void guard(() => todosApi.list(notebookId)).then((snapshot) => {
        if (snapshot && generation === request) setState({ status: 'ready', ...snapshot });
      });
    };
    const reloadForPath = (path: string) => {
      const id = todoIdFromPath(path);
      const file = id && todoDocumentPath(notebookId, id);
      if (!file || canonicalPath(file.path) !== canonicalPath(path)) return;
      reload();
    };
    const unsubscribeSaves = subscribeWorkspaceDocumentSaves(({ path }) => reloadForPath(path));
    const unsubscribeTitleEdits = subscribeTodoDocumentTitleEdits(reloadForPath);
    return () => { generation++; unsubscribeSaves(); unsubscribeTitleEdits(); };
  }, [guard, notebookId]);

  const mutateDocument = useCallback(async <T,>(id: string, operation: () => Promise<T>, deleted = false) => {
    const file = todoDocumentPath(notebookId, id);
    if (file && hasLiveUnsavedDocumentAtPath(file.path)) {
      const saved = await saveWorkspaceTransferSources([{ path: file.path }], file.root);
      if (!saved || hasLiveUnsavedDocumentAtPath(file.path)) throw new Error('TODO_DOCUMENT_BUSY');
    }
    const result = await operation();
    if (file && !deleted) {
      // Refresh retained editor buffers without overwriting a new unsaved draft.
      void externalDocuments.read(file.path, file.root).then((text) => {
        acceptBackgroundDocumentContent(file.path, text);
      }).catch(() => { if (activeNotebookId.current === notebookId) onActionErrorRef.current(); });
    }
    return result;
  }, [notebookId]);

  const replaceTodo = useCallback((saved: TodoItem) => {
    publish((previous) => ({
      ...previous,
      todos: previous.todos.some((todo) => todo.id === saved.id)
        ? previous.todos.map((todo) => (todo.id === saved.id ? saved : todo))
        : [saved, ...previous.todos],
    }));
  }, [publish]);

  const retry = useCallback(() => setReloadToken((value) => value + 1), []);

  const createTodo = useCallback(async (title: string) => {
    const created = await guard(() => todosApi.create(notebookId, title));
    if (created) replaceTodo(created);
    return created;
  }, [guard, notebookId, replaceTodo]);

  const updateTodo = useCallback(async (id: string, patch: TodoUpdatePatch) => {
    const saved = await guard(() => mutateDocument(id, () => todosApi.update(notebookId, id, patch)));
    if (saved) replaceTodo(saved);
    return saved;
  }, [guard, mutateDocument, notebookId, replaceTodo]);

  const setCompleted = useCallback(async (id: string, completed: boolean) => {
    const saved = await guard(() => mutateDocument(id, () => todosApi.setCompleted(notebookId, id, completed)));
    if (saved) replaceTodo(saved);
    return saved;
  }, [guard, mutateDocument, notebookId, replaceTodo]);

  const setArchived = useCallback(async (id: string, archived: boolean) => {
    const saved = await guard(() => mutateDocument(id, () => todosApi.setArchived(notebookId, id, archived)));
    if (saved) replaceTodo(saved);
    return saved;
  }, [guard, mutateDocument, notebookId, replaceTodo]);

  const setPriority = useCallback(async (id: string, priority: TodoPriority) => {
    const saved = await guard(() => mutateDocument(id, () => todosApi.setPriority(notebookId, id, priority)));
    if (saved) replaceTodo(saved);
    return saved;
  }, [guard, mutateDocument, notebookId, replaceTodo]);

  const setPinned = useCallback(async (id: string, pinned: boolean) => {
    const saved = await guard(() => mutateDocument(id, () => todosApi.setPinned(notebookId, id, pinned)));
    if (saved) replaceTodo(saved);
    return saved;
  }, [guard, mutateDocument, notebookId, replaceTodo]);

  const deleteTodo = useCallback(async (id: string) => {
    const done = await guard(async () => {
      await mutateDocument(id, () => todosApi.delete(notebookId, id), true);
      return true;
    });
    if (done) {
      publish((previous) => ({ ...previous, todos: previous.todos.filter((todo) => todo.id !== id) }));
    }
    return Boolean(done);
  }, [guard, mutateDocument, notebookId, publish]);

  const createTag = useCallback(async (name: string) => {
    const created = await guard(() => todosApi.createTag(notebookId, name));
    if (created) {
      publish((previous) => (
        previous.tags.some((tag) => tag.id === created.id)
          ? previous
          : { ...previous, tags: [...previous.tags, created] }
      ));
    }
    return created;
  }, [guard, notebookId, publish]);

  const deleteTag = useCallback(async (tagId: string) => {
    const done = await guard(async () => {
      await todosApi.deleteTag(notebookId, tagId);
      return true;
    });
    if (done) {
      publish((previous) => ({
        ...previous,
        tags: previous.tags.filter((tag) => tag.id !== tagId),
        todos: previous.todos.map((todo) => (
          todo.tagIds.includes(tagId)
            ? { ...todo, tagIds: todo.tagIds.filter((id) => id !== tagId) }
            : todo
        )),
      }));
    }
    return Boolean(done);
  }, [guard, notebookId, publish]);

  const setTags = useCallback(async (id: string, tagIds: string[]) => {
    const saved = await guard(() => mutateDocument(id, () => todosApi.setTags(notebookId, id, tagIds)));
    if (saved) replaceTodo(saved);
    return saved;
  }, [guard, mutateDocument, notebookId, replaceTodo]);

  return {
    status: state.status,
    todos: state.todos,
    tags: state.tags,
    retry,
    createTodo,
    updateTodo,
    setCompleted,
    setArchived,
    setPriority,
    setPinned,
    deleteTodo,
    createTag,
    deleteTag,
    setTags,
  };
}
