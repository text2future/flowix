'use client';

import {
  useCallback,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  CalendarDays,
  CalendarPlus,
  CalendarX,
  ChevronRight,
  CopyPlus,
  Flag,
  Link,
  Pin,
  Sun,
  Sunrise,
  Tag,
  Trash2,
} from 'lucide-react';
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  useDropdownContext,
} from '@shared/ui/dropdown-menu';
import { useI18n } from '@/lib/i18n';
import { DateValueInput } from '@features/document/public/property-value-inputs-api';
import { cn } from '@/lib/utils';
import type { TodoItem, TodoPriority, TodoTag, TodoUpdatePatch } from '@platform/tauri/client';
import { localDateWithOffset, TODO_PRIORITY_FLAG_CLASS } from '../model/todos-model';
import { TodoTagPicker } from './todo-tag-picker';

export interface TodoMoreMenuProps {
  todo: TodoItem;
  tags: TodoTag[];
  onUpdate: (id: string, patch: TodoUpdatePatch) => Promise<TodoItem | null>;
  onSetArchived: (id: string, archived: boolean) => void;
  onSetPriority: (id: string, priority: TodoPriority) => void;
  onSetPinned: (id: string, pinned: boolean) => void;
  onDelete: (id: string) => void;
  /** Closes the menu and opens the add-tag dialog for this todo. */
  onOpenAddTag: () => void;
  onDeleteTag: (tagId: string) => void;
  onSetTags: (id: string, tagIds: string[]) => void;
  onDuplicate: (todo: TodoItem) => Promise<void>;
  onCopyLink: (todo: TodoItem) => Promise<void>;
}

const PRIORITY_OPTIONS = [
  { value: 'high', labelKey: 'todos.menu.priority.high' },
  { value: 'medium', labelKey: 'todos.menu.priority.medium' },
  { value: 'low', labelKey: 'todos.menu.priority.low' },
  { value: 'none', labelKey: 'todos.menu.priority.none' },
] as const satisfies readonly { value: TodoPriority; labelKey: string }[];

const ICON_BUTTON_CLASS =
  'flex h-8 w-8 items-center justify-center rounded-lg text-[var(--foreground)] transition-colors hover:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--brand)] disabled:cursor-default disabled:opacity-35 disabled:hover:bg-transparent';

const MENU_ITEM_CLASS =
  'h-8 items-center gap-2 rounded-lg px-2 py-0 text-left hover:bg-[var(--hover-bg)] focus-visible:bg-[var(--hover-bg)]';

const MENU_SURFACE_CLASS =
  'w-[180px] max-w-[calc(100vw-16px)] rounded-xl border-[var(--border-popup)] p-1 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]';

/** Shared label row above the icon groups inside the menu. */
function GroupLabel({ children }: { children: ReactNode }) {
  return (
    <DropdownMenuLabel className="px-2 pb-1 pt-1 font-normal">
      {children}
    </DropdownMenuLabel>
  );
}

/**
 * Dropdown content for the todo `…` button, built on the shared DropdownMenu
 * surface (same positioning, outside-click, Escape, scroll and enter motion as
 * every other Flowix menu). Covers quick due dates, priority, pin, archive
 * ("give up"), tags, duplicate, copy link and delete.
 */
export function TodoMoreMenu({
  todo,
  tags,
  onUpdate,
  onSetArchived,
  onSetPriority,
  onSetPinned,
  onDelete,
  onOpenAddTag,
  onDeleteTag,
  onSetTags,
  onDuplicate,
  onCopyLink,
}: TodoMoreMenuProps) {
  const { t } = useI18n();
  const { open, setOpen } = useDropdownContext();
  const close = useCallback(() => setOpen(false), [setOpen]);
  const [view, setView] = useState<'root' | 'tags'>('root');
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [customDateOpen, setCustomDateOpen] = useState(false);
  const [dateAnchorRect, setDateAnchorRect] = useState<DOMRect | null>(null);
  const archived = todo.archivedAt !== null;
  const today = localDateWithOffset(0);
  const tomorrow = localDateWithOffset(1);
  const nextWeek = localDateWithOffset(7);

  // The menu content stays mounted while closed; start every opening fresh.
  useEffect(() => {
    if (open) return;
    setView('root');
    setConfirmingDelete(false);
    setCustomDateOpen(false);
  }, [open, todo.id]);

  // A delete confirmation expires on its own so the menu cannot stay armed.
  useEffect(() => {
    if (!confirmingDelete) return;
    const timer = window.setTimeout(() => setConfirmingDelete(false), 5000);
    return () => window.clearTimeout(timer);
  }, [confirmingDelete]);

  function setDueDate(value: string) {
    setCustomDateOpen(false);
    void onUpdate(todo.id, { dueDate: value });
  }

  function toggleTag(tagId: string) {
    const next = todo.tagIds.includes(tagId)
      ? todo.tagIds.filter((id) => id !== tagId)
      : [...todo.tagIds, tagId];
    onSetTags(todo.id, next);
  }

  const dateButtons: {
    key: string;
    label: string;
    value: string;
    icon: ReactNode;
  }[] = [
    { key: 'today', label: t('todos.menu.today'), value: today, icon: <Sun className="h-[18px] w-[18px]" aria-hidden="true" /> },
    { key: 'tomorrow', label: t('todos.menu.tomorrow'), value: tomorrow, icon: <Sunrise className="h-[18px] w-[18px]" aria-hidden="true" /> },
    { key: 'nextWeek', label: t('todos.menu.nextWeek'), value: nextWeek, icon: <CalendarPlus className="h-[18px] w-[18px]" aria-hidden="true" /> },
  ];

  return (
    <DropdownMenuContent align="end" sideOffset={6} className={MENU_SURFACE_CLASS}>
      <div role="menu" aria-label={t('todos.menu.label')}>
        {confirmingDelete ? (
          <div
            role="alertdialog"
            aria-label={t('todos.detail.deleteTitle')}
            className="flex flex-col gap-2.5 p-2 text-sm text-[var(--foreground)]"
          >
            <span>{t('todos.detail.deleteConfirm')}</span>
            <span className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setConfirmingDelete(false)}
                className="rounded-md px-2 py-1 text-xs text-[var(--muted-foreground)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--foreground)]"
              >
                {t('todos.actions.cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  onDelete(todo.id);
                  close();
                }}
                className="rounded-md border border-[var(--destructive)]/35 bg-[var(--destructive)]/10 px-2.5 py-1 text-xs font-medium text-[var(--destructive)] transition-colors hover:bg-[var(--destructive)]/20"
              >
                {t('todos.actions.confirmDelete')}
              </button>
            </span>
          </div>
        ) : view === 'tags' ? (
          <div role="dialog" aria-label={t('todos.tags.manage')}>
            {/* Sub-page header mirrors the agent settings "access / manage repositories"
                header: a quiet chevron + title clickable, same muted label typography. */}
            <div className="flex items-center gap-0.5 px-1.5 py-1.5">
              <button
                type="button"
                aria-label={t('todos.menu.back')}
                title={t('todos.menu.back')}
                onClick={() => setView('root')}
                className="inline-flex min-h-4 shrink-0 items-center gap-0.5 rounded text-xs leading-[1.2] text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] focus-visible:text-[var(--foreground)] focus-visible:outline-none"
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">{t('todos.tags.title')}</span>
              </button>
            </div>
            <TodoTagPicker
              embedded
              tags={tags}
              selectedTagIds={todo.tagIds}
              onToggleTag={toggleTag}
              onAddTag={() => {
                close();
                onOpenAddTag();
              }}
              onDeleteTag={onDeleteTag}
            />
          </div>
        ) : (
          <>
            <section aria-label={t('todos.menu.date')}>
              <GroupLabel>{t('todos.menu.date')}</GroupLabel>
              <div className="grid grid-cols-5 items-center px-1">
                {dateButtons.map((button) => {
                  const active = todo.dueDate === button.value;
                  return (
                    <button
                      key={button.key}
                      type="button"
                      aria-label={button.label}
                      aria-pressed={active}
                      title={button.label}
                      onClick={() => setDueDate(button.value)}
                      className={cn(ICON_BUTTON_CLASS, 'w-full min-w-0', active && 'bg-[var(--muted)]')}
                    >
                      {button.icon}
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-label={t('todos.menu.pickDate')}
                  aria-pressed={customDateOpen}
                  title={t('todos.menu.pickDate')}
                  onClick={(event) => {
                    setDateAnchorRect(event.currentTarget.getBoundingClientRect());
                    setCustomDateOpen((open) => !open);
                  }}
                  className={cn(ICON_BUTTON_CLASS, 'w-full min-w-0', customDateOpen && 'bg-[var(--muted)]')}
                >
                  <CalendarDays className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={t('todos.menu.clearDate')}
                  title={t('todos.menu.clearDate')}
                  disabled={!todo.dueDate}
                  onClick={() => setDueDate('')}
                  className={cn(ICON_BUTTON_CLASS, 'w-full min-w-0')}
                >
                  <CalendarX className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
              </div>
              {customDateOpen && dateAnchorRect && (
                <DateValueInput
                  hideTrigger
                  open
                  anchorRect={dateAnchorRect}
                  keepParentMenuOpen
                  value={todo.dueDate ?? ''}
                  onOpenChange={(next) => setCustomDateOpen(next)}
                  onChange={setDueDate}
                />
              )}
            </section>

            <section aria-label={t('todos.menu.priority')}>
              <GroupLabel>{t('todos.menu.priority')}</GroupLabel>
              <div className="flex items-center gap-0.5 px-1">
                {PRIORITY_OPTIONS.map((option) => {
                  const active = todo.priority === option.value;
                  const label = t(option.labelKey);
                  const colorClass = option.value === 'none'
                    ? 'text-[var(--muted-foreground)]'
                    : TODO_PRIORITY_FLAG_CLASS[option.value];
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-label={label}
                      aria-pressed={active}
                      title={label}
                      onClick={() => onSetPriority(todo.id, option.value)}
                      className={cn(ICON_BUTTON_CLASS, colorClass, active && 'bg-[var(--muted)]')}
                    >
                      <Flag
                        className={cn('h-[18px] w-[18px]', option.value !== 'none' && 'fill-current')}
                        aria-hidden="true"
                      />
                    </button>
                  );
                })}
              </div>
            </section>

            <DropdownMenuSeparator />

            <DropdownMenuItem
              role="menuitem"
              className={MENU_ITEM_CLASS}
              onClick={() => onSetPinned(todo.id, !todo.pinned)}
            >
              <Pin className={cn('h-4 w-4 shrink-0', todo.pinned && 'fill-current')} aria-hidden="true" />
              <span>{t(todo.pinned ? 'todos.menu.unpin' : 'todos.menu.pin')}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              role="menuitem"
              className={MENU_ITEM_CLASS}
              onClick={() => onSetArchived(todo.id, !archived)}
            >
              {archived
                ? <ArchiveRestore className="h-4 w-4 shrink-0" aria-hidden="true" />
                : <Archive className="h-4 w-4 shrink-0" aria-hidden="true" />}
              <span>{t(archived ? 'todos.menu.restore' : 'todos.menu.giveUp')}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              role="menuitem"
              keepOpenOnClick
              className={MENU_ITEM_CLASS}
              onClick={() => setView('tags')}
            >
              <Tag className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{t('todos.menu.tags')}</span>
              {todo.tagIds.length > 0 && (
                <span className="text-xs tabular-nums text-[var(--muted-foreground)]">{todo.tagIds.length}</span>
              )}
              <ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted-foreground)]" aria-hidden="true" />
            </DropdownMenuItem>

            <DropdownMenuSeparator />

            <DropdownMenuItem
              role="menuitem"
              className={MENU_ITEM_CLASS}
              onClick={() => void onDuplicate(todo)}
            >
              <CopyPlus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('todos.menu.duplicate')}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              role="menuitem"
              className={MENU_ITEM_CLASS}
              onClick={() => void onCopyLink(todo)}
            >
              <Link className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('todos.menu.copyLink')}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              role="menuitem"
              keepOpenOnClick
              className={cn(
                MENU_ITEM_CLASS,
                'mt-0.5 text-[var(--destructive)] hover:bg-[color-mix(in_srgb,var(--destructive)_8%,transparent)] focus-visible:bg-[color-mix(in_srgb,var(--destructive)_8%,transparent)]',
              )}
              onClick={() => setConfirmingDelete(true)}
            >
              <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t('todos.menu.delete')}</span>
            </DropdownMenuItem>
          </>
        )}
      </div>
    </DropdownMenuContent>
  );
}
