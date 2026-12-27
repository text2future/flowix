'use client';

import { useRef, useState, type FormEvent } from 'react';
import { ChevronDown, ChevronRight, Ellipsis, Flag, ListTodo, Pin, Plus } from 'lucide-react';
import { DropdownMenu, DropdownMenuTrigger } from '@shared/ui/dropdown-menu';
import { FlowixCheckbox } from '@shared/ui/flowix-checkbox';
import { OverlayScrollbar } from '@shared/ui/overlay-scrollbar';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type {
  TodoItem,
  TodoPriority,
  TodoTag,
  TodoUpdatePatch,
} from '@platform/tauri/client';
import {
  TODO_PRIORITY_FLAG_CLASS,
  formatCompletedDate,
  formatDueDate,
  localDateWithOffset,
  resolveTodoTags,
  type TodosFilter,
} from '../model/todos-model';
import {
  buildBoardColumns,
  buildTimelineBuckets,
  loadTodosViewPrefs,
  resolveGroupTags,
  saveTodosViewPrefs,
  type TodoDetailSettings,
  type TodosViewPrefs,
} from '../model/todos-view-model';
import { TodoAddTagDialog } from './todo-add-tag-dialog';
import { TodoListMenu } from './todo-list-menu';
import { TodoMoreMenu } from './todo-more-menu';

export interface TodosActions {
  onOpen: (id: string) => Promise<boolean>;
  onUpdate: (id: string, patch: TodoUpdatePatch) => Promise<TodoItem | null>;
  onSetArchived: (id: string, archived: boolean) => void;
  onSetPriority: (id: string, priority: TodoPriority) => void;
  onSetPinned: (id: string, pinned: boolean) => void;
  onDelete: (id: string) => void;
  onCreateTag: (name: string) => Promise<TodoTag | null>;
  onDeleteTag: (tagId: string) => void;
  onSetTags: (id: string, tagIds: string[]) => void;
  onDuplicate: (todo: TodoItem) => Promise<void>;
  onCopyLink: (todo: TodoItem) => Promise<void>;
}

type Actions = TodosActions;

interface TodosListPaneProps {
  notebookId: string;
  openId: string | null;
  actions: Actions;
  active: TodoItem[];
  completed: TodoItem[];
  tags: TodoTag[];
  archivedCount: number;
  filter: TodosFilter;
  completedCollapsed: boolean;
  onFilterChange: (filter: TodosFilter) => void;
  onToggleCompleted: (todo: TodoItem) => void;
  onToggleCompletedCollapsed: () => void;
  /** Resolves true when the todo was created; the input is cleared only then. */
  onCreate: (title: string) => Promise<boolean>;
}

export function TodosListPane({
  notebookId,
  openId,
  actions,
  active,
  completed,
  tags,
  archivedCount,
  filter,
  completedCollapsed,
  onFilterChange,
  onToggleCompleted,
  onToggleCompletedCollapsed,
  onCreate,
}: TodosListPaneProps) {
  const { t, language } = useI18n();
  const [prefs, setPrefs] = useState<TodosViewPrefs>(() => loadTodosViewPrefs(notebookId));
  const [selection, setSelection] = useState<{ id: string; from: string | null } | null>(null);
  if (selection && selection.from !== openId) setSelection(null);
  const selectedId = selection?.id ?? openId;
  const [draftTitle, setDraftTitle] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [listMenuOpen, setListMenuOpen] = useState(false);
  const [addTagOpen, setAddTagOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function updatePrefs(patch: Partial<TodosViewPrefs>) {
    setPrefs((current) => {
      const next = { ...current, ...patch };
      saveTodosViewPrefs(notebookId, next);
      return next;
    });
  }

  async function createGroupTag(name: string): Promise<boolean> {
    const created = await actions.onCreateTag(name);
    if (!created) return false;
    if (!prefs.groupTagIds.includes(created.id)) {
      updatePrefs({ groupTagIds: [...prefs.groupTagIds, created.id] });
    }
    return true;
  }

  function selectTodo(id: string) {
    const request = { id, from: openId };
    setSelection(request);
    void actions.onOpen(id).then((opened) => {
      if (!opened) setSelection((current) => current === request ? null : current);
    });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = draftTitle.trim();
    if (!title || submitting) return;
    setSubmitting(true);
    const created = await onCreate(title);
    setSubmitting(false);
    if (created) {
      setDraftTitle('');
      inputRef.current?.focus();
    }
  }

  const archivedView = filter.kind === 'archived';
  const tagFilter = filter.kind === 'active' ? filter.tagId : null;
  const emptyMessage = archivedView
    ? t('todos.emptyArchived')
    : tagFilter !== null
      ? t('todos.emptyTag')
      : t('todos.empty');

  const today = localDateWithOffset(0);
  const groupTags = resolveGroupTags(prefs.groupTagIds, tags);
  const showCompleted = !prefs.hideCompleted;
  const groupedList = prefs.view === 'list' && filter.kind === 'active' && filter.tagId === null && groupTags.length > 0;
  const boardColumns = buildBoardColumns(active, prefs.groupTagIds, tags, today);
  const timelineBuckets = buildTimelineBuckets(active);
  const isEmpty = active.length === 0 && (completed.length === 0 || !showCompleted);

  function renderRow(todo: TodoItem) {
    return (
      <TodoRow
        key={todo.id}
        todo={todo}
        tags={tags}
        actions={actions}
        details={prefs.details}
        detailed={prefs.showDetails}
        selected={selectedId === todo.id}
        onSelect={selectTodo}
        onToggleCompleted={onToggleCompleted}
      />
    );
  }

  const completedSection = showCompleted && completed.length > 0 && (
    <section className="mt-3" aria-label={t('todos.completed.label')}>
      <button
        type="button"
        aria-expanded={!completedCollapsed}
        onClick={onToggleCompletedCollapsed}
        className="flex w-full items-center gap-1 rounded-md py-1.5 text-left text-sm text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--brand)]"
      >
        {completedCollapsed
          ? <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          : <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />}
        <span className="inline-flex items-baseline gap-1">
          <span className="font-semibold text-[var(--foreground)]">{t('todos.completed.label')}</span>
          {/* The CJK glyph bottom sits slightly below the baseline, so nudge the
              digits down by 1px to line them up with the text's visual bottom. */}
          <span className="translate-y-px font-mono text-xs leading-none text-[var(--muted-foreground)]">{completed.length}</span>
        </span>
      </button>
      {!completedCollapsed && (
        <ul className="space-y-0.5">
          {completed.map(renderRow)}
        </ul>
      )}
    </section>
  );

  function columnLabel(column: ReturnType<typeof buildBoardColumns>[number]): string {
    return column.tag ? column.tag.name : t(column.labelKey ?? 'todos.board.ungrouped');
  }

  return (
    <aside
      aria-label={t('todos.title')}
      className="mx-auto flex h-full min-h-0 w-full min-w-0 max-w-[600px] flex-col"
    >
      <div className="flex h-16 shrink-0 items-center gap-2">
        <ListTodo className="h-5 w-5 shrink-0" aria-hidden="true" />
        <h1 className="shrink-0 text-xl font-semibold">{t('todos.title')}</h1>
        <div className="ml-auto flex shrink-0 items-center">
          <DropdownMenu open={listMenuOpen} onOpenChange={setListMenuOpen} className="flex shrink-0">
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('todos.toolbar.more')}
                aria-haspopup="menu"
                aria-expanded={listMenuOpen}
                className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--foreground)] data-[state=open]:bg-[var(--muted)] data-[state=open]:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--brand)]"
              >
                <Ellipsis className="h-4 w-4" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <TodoListMenu
              prefs={prefs}
              onUpdatePrefs={updatePrefs}
              filter={filter}
              tags={tags}
              archivedCount={archivedCount}
              onFilterChange={onFilterChange}
              onOpenAddTag={() => setAddTagOpen(true)}
            />
          </DropdownMenu>
        </div>
      </div>

      {/* Left rhythm matches TodoRow: the `+` sits exactly over the checkbox
          (`pl-1.5` + centered 16px box in a `w-8` slot) and the input text
          starts at the same 38px offset as the task title. */}
      <form onSubmit={(event) => void handleSubmit(event)} className="mb-4 flex h-10 shrink-0 items-center gap-2 rounded-[10px] border border-transparent bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] pl-3.5 pr-3 transition-colors focus-within:border-[var(--brand)]">
        <Plus className="h-4 w-4 shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
        <input
          ref={inputRef}
          value={draftTitle}
          onChange={(event) => setDraftTitle(event.target.value)}
          placeholder={t('todos.addPlaceholder')}
          aria-label={t('todos.addPlaceholder')}
          disabled={submitting}
          className="min-w-0 flex-1 bg-transparent text-sm text-[var(--foreground)] outline-none placeholder:text-[var(--muted-foreground)]"
        />
      </form>

      <OverlayScrollbar
        className="flex min-h-0 flex-1 flex-col"
        scrollerClassName="min-h-0 flex-1 overflow-y-auto pb-6"
      >
        {isEmpty && (
          <p className="px-2 py-6 text-center text-xs text-[var(--muted-foreground)]">{emptyMessage}</p>
        )}

        {prefs.view === 'list' && (
          <>
            {groupedList ? (
              boardColumns.map((column) => (
                <section key={column.id} className="mb-3" aria-label={columnLabel(column)}>
                  <GroupHeader label={columnLabel(column)} count={column.items.length} />
                  <ul className="space-y-0.5">
                    {column.items.map(renderRow)}
                    {column.items.length === 0 && (
                      <li className="px-2 py-2 text-xs text-[var(--muted-foreground)]">{t('todos.board.empty')}</li>
                    )}
                  </ul>
                </section>
              ))
            ) : active.length > 0 && (
              <ul aria-label={t('todos.list.label')} className="space-y-0.5">
                {active.map(renderRow)}
              </ul>
            )}
            {completedSection}
          </>
        )}

        {prefs.view === 'board' && (
          <div
            role="group"
            aria-label={t('todos.view.board')}
            className="flex min-h-full items-start gap-3 overflow-x-auto pb-4"
          >
            {boardColumns.map((column) => (
              <section
                key={column.id}
                aria-label={columnLabel(column)}
                className="flex w-[228px] shrink-0 flex-col rounded-xl bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] p-2"
              >
                <div className="flex items-center justify-between gap-2 px-1 pb-2 text-xs font-medium text-[var(--muted-foreground)]">
                  <span className="min-w-0 truncate">{columnLabel(column)}</span>
                  <span className="shrink-0 font-mono text-[11px] leading-none">{column.items.length}</span>
                </div>
                <div className="flex flex-col gap-1.5">
                  {column.items.map((todo) => (
                    <BoardCard
                      key={todo.id}
                      todo={todo}
                      tags={tags}
                      details={prefs.details}
                      detailed={prefs.showDetails}
                      selected={selectedId === todo.id}
                      onSelect={selectTodo}
                      onToggleCompleted={onToggleCompleted}
                    />
                  ))}
                  {column.items.length === 0 && (
                    <p className="px-1 py-3 text-center text-[11px] text-[var(--muted-foreground)]">{t('todos.board.empty')}</p>
                  )}
                </div>
              </section>
            ))}
            {completedSection && (
              <section
                aria-label={t('todos.completed.label')}
                className="flex w-[228px] shrink-0 flex-col rounded-xl bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] p-2"
              >
                <div className="flex items-center justify-between gap-2 px-1 pb-2 text-xs font-medium text-[var(--muted-foreground)]">
                  <span className="min-w-0 truncate">{t('todos.completed.label')}</span>
                  <span className="shrink-0 font-mono text-[11px] leading-none">{completed.length}</span>
                </div>
                <div className="flex flex-col gap-1.5">
                  {completed.map((todo) => (
                    <BoardCard
                      key={todo.id}
                      todo={todo}
                      tags={tags}
                      details={prefs.details}
                      detailed={prefs.showDetails}
                      selected={selectedId === todo.id}
                      onSelect={selectTodo}
                      onToggleCompleted={onToggleCompleted}
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {prefs.view === 'timeline' && (
          <>
            {timelineBuckets.map((bucket) => (
              <section
                key={bucket.key}
                className="mb-3"
                aria-label={bucket.dueDate ? formatDueDate(bucket.dueDate, language) : t('todos.timeline.noDate')}
              >
                <GroupHeader
                  label={bucket.dueDate ? formatDueDate(bucket.dueDate, language) : t('todos.timeline.noDate')}
                  count={bucket.items.length}
                />
                <ul className="space-y-0.5">{bucket.items.map(renderRow)}</ul>
              </section>
            ))}
            {completedSection}
          </>
        )}
      </OverlayScrollbar>
      <TodoAddTagDialog
        open={addTagOpen}
        onOpenChange={setAddTagOpen}
        onCreateTag={createGroupTag}
      />
    </aside>
  );
}

function GroupHeader({ label, count }: { label: string; count: number }) {
  return (
    <div className="flex items-center gap-1.5 px-2 py-1.5 text-sm text-[var(--muted-foreground)]">
      <span className="inline-flex min-w-0 items-baseline gap-1">
        <span className="min-w-0 truncate font-semibold text-[var(--foreground)]">{label}</span>
        <span className="shrink-0 translate-y-px font-mono text-xs leading-none text-[var(--muted-foreground)]">{count}</span>
      </span>
    </div>
  );
}

const TRAILING_DATE_CLASS =
  'min-w-0 truncate text-xs text-[var(--muted-foreground)]';

function TodoMeta({
  todo,
  tags,
  details,
  language,
}: {
  todo: TodoItem;
  tags: TodoTag[];
  details: TodoDetailSettings;
  language: string;
}) {
  const todoTags = details.tags ? resolveTodoTags(todo, tags) : [];
  return (
    <>
      {todoTags.length > 0 && (
        <span className="flex min-w-0 max-w-[45%] items-center gap-1 overflow-hidden">
          {todoTags.slice(0, 2).map((tag) => (
            <span
              key={tag.id}
              className="max-w-[72px] truncate rounded-full bg-[var(--muted)] px-1.5 py-0.5 text-[12.3px] leading-[17.6px] text-[var(--muted-foreground)]"
            >
              {tag.name}
            </span>
          ))}
          {todoTags.length > 2 && (
            <span className="text-[12.3px] leading-[17.6px] text-[var(--muted-foreground)]">+{todoTags.length - 2}</span>
          )}
        </span>
      )}
      {details.dueDate && todo.completed && todo.completedAt !== null && (
        <span className={TRAILING_DATE_CLASS}>{formatCompletedDate(todo.completedAt, language)}</span>
      )}
      {details.dueDate && !todo.completed && todo.dueDate && (
        <span className={TRAILING_DATE_CLASS}>{formatDueDate(todo.dueDate, language)}</span>
      )}
    </>
  );
}

function TodoRow({
  selected,
  onSelect,
  todo,
  tags,
  actions,
  details,
  detailed,
  onToggleCompleted,
}: {
  selected: boolean;
  onSelect: (id: string) => void;
  todo: TodoItem;
  tags: TodoTag[];
  actions: Actions;
  details: TodoDetailSettings;
  detailed: boolean;
  onToggleCompleted: (todo: TodoItem) => void;
}) {
  const { t, language } = useI18n();
  const note = todo.note.trim();

  const [editing, setEditing] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [addTagOpen, setAddTagOpen] = useState(false);

  async function createTag(name: string): Promise<boolean> {
    const created = await actions.onCreateTag(name);
    if (!created) return false;
    if (!todo.tagIds.includes(created.id)) {
      actions.onSetTags(todo.id, [...todo.tagIds, created.id]);
    }
    return true;
  }

  return (
    <li>
      <div
        className={cn(
          'group relative flex items-center rounded-[10px] pl-1.5 pr-3.5 transition-colors',
          selected ? 'bg-[var(--muted)]' : 'hover:bg-[var(--muted)]',
        )}
      >
        <span className="flex h-10 w-8 shrink-0 items-center justify-center">
          <FlowixCheckbox
            className="flowix-hand-checkbox--task"
            checked={todo.completed}
            onCheckedChange={() => onToggleCompleted(todo)}
            aria-label={todo.completed ? t('todos.actions.markIncomplete') : t('todos.actions.markComplete')}
          />
        </span>
        <div className="flex min-w-0 flex-1 self-stretch border-b border-[color-mix(in_srgb,var(--foreground)_7%,transparent)] group-hover:border-transparent group-focus-within:border-transparent">
          <div className={cn(
            'flex min-w-0 flex-1 flex-col justify-center',
            detailed ? 'py-1.5' : 'h-10',
          )}>
            {editing ? (
              <TodoTitle todo={todo} onUpdate={actions.onUpdate} onFinish={() => setEditing(false)} />
            ) : (
              <button
                type="button"
                className={cn(
                  'flex min-w-0 flex-1 text-left focus-visible:ring-1 focus-visible:ring-[var(--brand)]',
                  detailed ? 'flex-wrap items-center gap-x-1.5 gap-y-0.5 rounded-md' : 'h-full items-center gap-1.5 rounded-md',
                )}
                aria-current={selected ? 'true' : undefined}
                title={t(selected ? 'todos.actions.editTitle' : 'todos.detail.label')}
                onClick={() => selected ? setEditing(true) : onSelect(todo.id)}
              >
                <span className={cn('min-w-0 flex-1 truncate text-sm', todo.completed && 'text-[var(--muted-foreground)]')}>
                  {todo.title}
                </span>
                {((details.priority && todo.priority !== 'none') || todo.pinned) && (
                  <span className="flex shrink-0 items-center gap-0">
                    {details.priority && todo.priority !== 'none' && (
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center">
                        <Flag
                          aria-hidden="true"
                          className={cn('h-3 w-3 shrink-0 fill-current', TODO_PRIORITY_FLAG_CLASS[todo.priority])}
                        />
                      </span>
                    )}
                    {todo.pinned && (
                      <span
                        role="img"
                        aria-label={t('todos.menu.pin')}
                        title={t('todos.menu.pin')}
                        className="flex h-7 w-7 shrink-0 items-center justify-center"
                      >
                        <Pin aria-hidden="true" className="h-3 w-3 fill-current text-[var(--muted-foreground)]" />
                      </span>
                    )}
                  </span>
                )}
                {!detailed && <TodoMeta todo={todo} tags={tags} details={details} language={language} />}
                {detailed && ((details.note && note) || (details.tags && todo.tagIds.length > 0) || details.dueDate) && (
                  <span className="flex w-full min-w-0 items-center gap-1.5">
                    {details.note && note && (
                      <span className="min-w-0 flex-1 truncate text-xs text-[var(--muted-foreground)]">{note}</span>
                    )}
                    <TodoMeta todo={todo} tags={tags} details={details} language={language} />
                  </span>
                )}
              </button>
            )}
          </div>
          <DropdownMenu
            open={menuOpen}
            onOpenChange={setMenuOpen}
            className={cn(
              'flex shrink-0 items-center overflow-hidden transition-[width,opacity] duration-150',
              '[@media(hover:hover)]:w-0 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:pointer-events-none',
              'group-hover:[@media(hover:hover)]:w-7 group-hover:[@media(hover:hover)]:opacity-100 group-hover:[@media(hover:hover)]:pointer-events-auto',
              'group-focus-within:[@media(hover:hover)]:w-7 group-focus-within:[@media(hover:hover)]:opacity-100 group-focus-within:[@media(hover:hover)]:pointer-events-auto',
              menuOpen && '!w-7 !opacity-100 !pointer-events-auto',
            )}
          >
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('memo.fileTree.moreActions')}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--foreground)]"
              >
                <Ellipsis className="h-4 w-4" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <TodoMoreMenu
              todo={todo}
              tags={tags}
              onUpdate={actions.onUpdate}
              onSetArchived={actions.onSetArchived}
              onSetPriority={actions.onSetPriority}
              onSetPinned={actions.onSetPinned}
              onDelete={actions.onDelete}
              onOpenAddTag={() => setAddTagOpen(true)}
              onDeleteTag={actions.onDeleteTag}
              onSetTags={actions.onSetTags}
              onDuplicate={actions.onDuplicate}
              onCopyLink={actions.onCopyLink}
            />
          </DropdownMenu>
        </div>
      </div>
      <TodoAddTagDialog
        open={addTagOpen}
        onOpenChange={setAddTagOpen}
        onCreateTag={createTag}
      />
    </li>
  );
}

function BoardCard({
  todo,
  tags,
  details,
  detailed,
  selected,
  onSelect,
  onToggleCompleted,
}: {
  todo: TodoItem;
  tags: TodoTag[];
  details: TodoDetailSettings;
  detailed: boolean;
  selected: boolean;
  onSelect: (id: string) => void;
  onToggleCompleted: (todo: TodoItem) => void;
}) {
  const { t, language } = useI18n();
  const todoTags = details.tags ? resolveTodoTags(todo, tags) : [];
  const note = todo.note.trim();
  return (
    <div
      className={cn(
        'flex items-start gap-1 rounded-lg border border-[color-mix(in_srgb,var(--foreground)_7%,transparent)] p-1.5 transition-colors',
        selected ? 'bg-[var(--card)] ring-1 ring-[var(--brand)]' : 'bg-[var(--card)] hover:bg-[var(--muted)]',
      )}
    >
      <span className="flex h-6 w-6 shrink-0 items-center justify-center">
        <FlowixCheckbox
          className="flowix-hand-checkbox--task"
          checked={todo.completed}
          onCheckedChange={() => onToggleCompleted(todo)}
          aria-label={todo.completed ? t('todos.actions.markIncomplete') : t('todos.actions.markComplete')}
        />
      </span>
      <div className="min-w-0 flex-1 py-0.5">
        <button
          type="button"
          onClick={() => onSelect(todo.id)}
          className="flex w-full min-w-0 items-center gap-1 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--brand)]"
        >
          <span className={cn('min-w-0 flex-1 text-sm leading-5 break-words', todo.completed && 'text-[var(--muted-foreground)]')}>
            {todo.title}
          </span>
          {details.priority && todo.priority !== 'none' && (
            <Flag
              aria-hidden="true"
              className={cn('h-3 w-3 shrink-0 fill-current', TODO_PRIORITY_FLAG_CLASS[todo.priority])}
            />
          )}
          {todo.pinned && (
            <span
              role="img"
              aria-label={t('todos.menu.pin')}
              title={t('todos.menu.pin')}
              className="flex h-3 w-3 shrink-0 items-center justify-center"
            >
              <Pin aria-hidden="true" className="h-3 w-3 fill-current text-[var(--muted-foreground)]" />
            </span>
          )}
        </button>
        {detailed && details.note && note && (
          <p className="mt-0.5 line-clamp-2 text-xs text-[var(--muted-foreground)]">{note}</p>
        )}
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
          {todoTags.slice(0, 3).map((tag) => (
            <span
              key={tag.id}
              className="max-w-[96px] truncate rounded-full bg-[var(--muted)] px-1.5 py-0.5 text-[10px] leading-4 text-[var(--muted-foreground)]"
            >
              {tag.name}
            </span>
          ))}
          {details.dueDate && todo.dueDate && (
            <span className="text-[11px] text-[var(--muted-foreground)]">{formatDueDate(todo.dueDate, language)}</span>
          )}
        </div>
      </div>
    </div>
  );
}

function TodoTitle({ todo, onUpdate, onFinish }: Pick<TodosActions, 'onUpdate'> & { todo: TodoItem; onFinish: () => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const cancelled = useRef(false);

  async function commitTitle() {
    const title = draft?.trim();
    if (!cancelled.current && title && title !== todo.title && !saving) {
      setSaving(true);
      await onUpdate(todo.id, { title });
      setSaving(false);
    }
    cancelled.current = false;
    setDraft(null);
    onFinish();
  }

  return (
    <input
      autoFocus
      aria-label={t('todos.detail.titleLabel')}
      value={draft ?? todo.title}
      readOnly={saving}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={(event) => {
        event.currentTarget.scrollLeft = 0;
        void commitTitle();
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key !== 'Enter' && event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        cancelled.current = event.key === 'Escape';
        event.currentTarget.blur();
      }}
      className={cn(
        'min-w-0 truncate bg-transparent outline-none focus:text-clip focus:text-[var(--foreground)]',
        'h-full flex-1 text-sm',
        todo.completed && 'text-[var(--muted-foreground)]',
      )}
    />
  );
}
