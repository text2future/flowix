'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { AlertCircle, LoaderCircle, RotateCw } from 'lucide-react';
import type { WorkspaceSurfaceRenderContext } from '@features/surface/public/shell-api';
import type { TodoItem, TodoUpdatePatch } from '@platform/tauri/client';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { useTodos } from '../hooks/use-todos';
import {
  ALL_ACTIVE_TODOS,
  selectVisibleTodos,
  type TodosFilter,
} from '../model/todos-model';
import { useColumnIndex, useWorkspaceSessionStore } from '@features/workspace/public/session-api';
import { describeAdjacentTarget } from '@features/workspace/public/adjacent-content-api';
import { canonicalPath } from '@/lib/path';
import { setTodoDocumentTitle, todoIdFromPath } from '@shared/lib/todo-document';
import { openTodoItem, todoDocumentPath } from '../public/open-todos';
import { TodosListPane } from './todos-list-pane';

export interface TodosSurfaceProps {
  notebookId: string;
  context: WorkspaceSurfaceRenderContext;
}

export function TodosSurface(props: TodosSurfaceProps) {
  return <NotebookTodosSurface key={props.notebookId} {...props} />;
}

function NotebookTodosSurface({ notebookId, context }: TodosSurfaceProps) {
  const { t } = useI18n();
  const reportPresentation = context.reportPresentation;
  // Surface navigation can remount the list. Recover selection from the actual
  // document in the other column, including after history navigation or a swap.
  const destination = useColumnIndex(context.host) === 0 ? 1 : 0;
  const adjacentPath = useWorkspaceSessionStore((state) => {
    if (!state.browserLayout.visible) return null;
    const other = state.sessions[state.placement[destination]];
    return describeAdjacentTarget(other.navigation.current?.target)?.path ?? null;
  });
  const adjacentId = adjacentPath && todoIdFromPath(adjacentPath);
  const document = adjacentId && todoDocumentPath(notebookId, adjacentId);
  const openId = document && adjacentPath && canonicalPath(document.path) === canonicalPath(adjacentPath)
    ? adjacentId : null;
  const handleActionError = useCallback(() => {
    toast.error(t('todos.error.actionFailed'));
  }, [t]);
  const {
    status,
    todos,
    tags,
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
  } = useTodos(notebookId, handleActionError);

  const [filter, setFilter] = useState<TodosFilter>(ALL_ACTIVE_TODOS);
  const [completedCollapsed, setCompletedCollapsed] = useState(false);
  useEffect(() => {
    reportPresentation?.({ title: t('todos.title'), state: { status: 'ready' } });
  }, [reportPresentation, t]);
  // Task documents are titled by the task name, never by their id filename.
  useEffect(() => {
    for (const todo of todos) {
      const file = todoDocumentPath(notebookId, todo.id);
      if (file) setTodoDocumentTitle(file.path, todo.title);
    }
  }, [notebookId, todos]);

  // A tag filter whose tag disappeared (deleted here or in another window) falls back to All.
  useEffect(() => {
    if (filter.kind === 'active' && filter.tagId !== null && !tags.some((tag) => tag.id === filter.tagId)) {
      setFilter(ALL_ACTIVE_TODOS);
    }
  }, [filter, tags]);

  const visible = useMemo(() => selectVisibleTodos(todos, filter), [todos, filter]);
  const archivedCount = useMemo(() => todos.filter((todo) => todo.archivedAt !== null).length, [todos]);

  const handleCreate = useCallback(async (title: string) => {
    if (filter.kind === 'archived') setFilter(ALL_ACTIVE_TODOS);
    const created = await createTodo(title);
    return Boolean(created);
  }, [createTodo, filter.kind]);

  const handleToggleCompleted = useCallback((todo: TodoItem) => {
    void setCompleted(todo.id, !todo.completed);
  }, [setCompleted]);

  const handleDeleteTag = useCallback((tagId: string) => {
    // Clear a matching filter first so the selection is not temporarily stranded.
    if (filter.kind === 'active' && filter.tagId === tagId) setFilter(ALL_ACTIVE_TODOS);
    void deleteTag(tagId);
  }, [deleteTag, filter]);

  const handleDuplicate = useCallback(async (todo: TodoItem) => {
    const suffix = t('todos.menu.duplicateSuffix');
    const title = `${todo.title.slice(0, 500 - suffix.length)}${suffix}`.trim();
    const created = await createTodo(title);
    if (!created) return;
    const patch: TodoUpdatePatch = {};
    if (todo.note) patch.note = todo.note;
    if (todo.dueDate) patch.dueDate = todo.dueDate;
    if (Object.keys(patch).length > 0) await updateTodo(created.id, patch);
    if (todo.priority !== 'none') await setPriority(created.id, todo.priority);
    if (todo.tagIds.length > 0) await setTags(created.id, todo.tagIds);
  }, [createTodo, setPriority, setTags, t, updateTodo]);

  const handleCopyLink = useCallback(async (todo: TodoItem) => {
    const relativePath = `.flowx/todos/${todo.id}.md`;
    const link = `flowix://open?notebookId=${encodeURIComponent(notebookId)}&f=${encodeURIComponent(relativePath)}`;
    try {
      await navigator.clipboard.writeText(link);
      toast.success(t('todos.menu.linkCopied'));
    } catch {
      toast.error(t('todos.error.actionFailed'));
    }
  }, [notebookId, t]);

  const actions = {
    onUpdate: updateTodo,
    onSetArchived: (id: string, archived: boolean) => { void setArchived(id, archived); },
    onSetPriority: (id: string, priority: TodoItem['priority']) => { void setPriority(id, priority); },
    onSetPinned: (id: string, pinned: boolean) => { void setPinned(id, pinned); },
    onDelete: (id: string) => { void deleteTodo(id); },
    onCreateTag: createTag,
    onDeleteTag: handleDeleteTag,
    onSetTags: (id: string, ids: string[]) => { void setTags(id, ids); },
    onDuplicate: handleDuplicate,
    onCopyLink: handleCopyLink,
  };

  return (
    <div
      className="flex h-full min-h-0 w-full px-4 bg-[var(--document-bg,var(--background))] text-[var(--foreground)]"
    >
      {status === 'loading' && (
        <div role="status" className="flex h-full w-full items-center justify-center gap-2 text-sm text-[var(--muted-foreground)]">
          <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t('todos.loading')}
        </div>
      )}
      {status === 'error' && (
        <div role="alert" className="flex h-full w-full flex-col items-center justify-center gap-3 text-sm text-[var(--muted-foreground)]">
          <AlertCircle className="h-5 w-5" aria-hidden="true" />
          <p>{t('todos.loadFailed')}</p>
          <button
            type="button"
            onClick={retry}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 text-xs text-[var(--foreground)] transition-colors hover:bg-[var(--hover-bg)]"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            {t('todos.retry')}
          </button>
        </div>
      )}
      {status === 'ready' && (
        <TodosListPane
          key={notebookId}
          notebookId={notebookId}
          openId={openId}
          active={visible.active}
          completed={visible.completed}
          tags={tags}
          archivedCount={archivedCount}
          filter={filter}
          completedCollapsed={completedCollapsed}
          onFilterChange={setFilter}
          onToggleCompleted={handleToggleCompleted}
          onToggleCompletedCollapsed={() => setCompletedCollapsed((value) => !value)}
          onCreate={handleCreate}
          actions={{ ...actions, onOpen: (id) => openTodoItem(notebookId, id, destination) }}
        />
      )}
    </div>
  );
}
