import { useEffect, useState, type ReactNode } from 'react';
import {
  AlignLeft,
  ArrowLeft,
  Check,
  EyeOff,
  Plus,
  Settings2,
} from 'lucide-react';
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  useDropdownContext,
} from '@shared/ui/dropdown-menu';
import { useI18n } from '@/lib/i18n';
import type { TodoTag } from '@platform/tauri/client';
import type { TodosFilter } from '../model/todos-model';
import type { TodosViewPrefs } from '../model/todos-view-model';

interface TodoListMenuProps {
  prefs: TodosViewPrefs;
  onUpdatePrefs: (patch: Partial<TodosViewPrefs>) => void;
  filter: TodosFilter;
  tags: TodoTag[];
  archivedCount: number;
  onFilterChange: (filter: TodosFilter) => void;
  onOpenAddTag: () => void;
}

const MENU_ITEM_CLASS =
  'h-8 items-center gap-2 rounded-lg px-2 py-0 text-left hover:bg-[var(--hover-bg)] focus-visible:bg-[var(--hover-bg)]';
const MENU_SURFACE_CLASS =
  'w-[180px] max-w-[calc(100vw-16px)] rounded-xl border-[var(--border-popup)] p-1 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]';

function GroupLabel({ children }: { children: ReactNode }) {
  return (
    <DropdownMenuLabel className="px-2 pb-1 pt-1 font-normal">
      {children}
    </DropdownMenuLabel>
  );
}

/** Trailing check mark for toggle rows. */
function CheckMark({ shown }: { shown: boolean }) {
  return shown ? <Check className="ml-auto h-4 w-4 shrink-0 text-[var(--foreground)]" aria-hidden="true" /> : null;
}

/**
 * View-level "..." menu at the top right of the todo pane, mirroring the
 * product's shared dropdown: view switcher, hide completed, show details,
 * display settings, add group and the tag/archive filter entries.
 */
export function TodoListMenu({
  prefs,
  onUpdatePrefs,
  filter,
  tags,
  archivedCount,
  onFilterChange,
  onOpenAddTag,
}: TodoListMenuProps) {
  const { t } = useI18n();
  const { open } = useDropdownContext();
  const [view, setView] = useState<'root' | 'settings'>('root');

  useEffect(() => {
    if (open) return;
    setView('root');
  }, [open]);

  return (
    <DropdownMenuContent align="end" sideOffset={6} className={MENU_SURFACE_CLASS}>
      <div role="menu" aria-label={t('todos.toolbar.more')}>
        {view === 'root' && (
          <>
            <DropdownMenuItem
              role="menuitemcheckbox"
              ariaChecked={!prefs.hideCompleted}
              className={MENU_ITEM_CLASS}
              onClick={() => onUpdatePrefs({ hideCompleted: !prefs.hideCompleted })}
            >
              <EyeOff className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{t('todos.view.hideCompleted')}</span>
              <CheckMark shown={prefs.hideCompleted} />
            </DropdownMenuItem>
            <DropdownMenuItem
              role="menuitemcheckbox"
              ariaChecked={prefs.showDetails}
              className={MENU_ITEM_CLASS}
              onClick={() => onUpdatePrefs({ showDetails: !prefs.showDetails })}
            >
              <AlignLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{t('todos.view.showDetails')}</span>
              <CheckMark shown={prefs.showDetails} />
            </DropdownMenuItem>
            <DropdownMenuItem
              role="menuitem"
              keepOpenOnClick
              className={MENU_ITEM_CLASS}
              onClick={() => setView('settings')}
            >
              <Settings2 className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{t('todos.view.settings')}</span>
            </DropdownMenuItem>
            <DropdownMenuItem
              role="menuitem"
              className={MENU_ITEM_CLASS}
              onClick={() => onOpenAddTag()}
            >
              <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{t('todos.view.addGroup')}</span>
            </DropdownMenuItem>

            <DropdownMenuSeparator />

            <section aria-label={t('todos.menu.filter')}>
              <GroupLabel>{t('todos.menu.filter')}</GroupLabel>
              <DropdownMenuItem
                role="menuitemradio"
                ariaChecked={filter.kind === 'active' && filter.tagId === null}
                className={MENU_ITEM_CLASS}
                onClick={() => onFilterChange({ kind: 'active', tagId: null })}
              >
                <span className="min-w-0 flex-1 truncate">{t('todos.filters.all')}</span>
                <CheckMark shown={filter.kind === 'active' && filter.tagId === null} />
              </DropdownMenuItem>
              {tags.map((tag) => {
                const selected = filter.kind === 'active' && filter.tagId === tag.id;
                return (
                  <DropdownMenuItem
                    key={tag.id}
                    role="menuitemradio"
                    ariaChecked={selected}
                    className={MENU_ITEM_CLASS}
                    onClick={() => onFilterChange({ kind: 'active', tagId: tag.id })}
                  >
                    <span className="min-w-0 flex-1 truncate">{tag.name}</span>
                    <CheckMark shown={selected} />
                  </DropdownMenuItem>
                );
              })}
              <DropdownMenuItem
                role="menuitemradio"
                ariaChecked={filter.kind === 'archived'}
                className={MENU_ITEM_CLASS}
                onClick={() => onFilterChange({ kind: 'archived' })}
              >
                <span className="min-w-0 flex-1 truncate">
                  {archivedCount > 0 ? `${t('todos.filters.archived')} ${archivedCount}` : t('todos.filters.archived')}
                </span>
                <CheckMark shown={filter.kind === 'archived'} />
              </DropdownMenuItem>
            </section>
          </>
        )}

        {view === 'settings' && (
          <div role="dialog" aria-label={t('todos.settings.title')} className="p-0.5">
            <div className="flex items-center gap-1.5 pb-1.5">
              <button
                type="button"
                aria-label={t('todos.menu.back')}
                title={t('todos.menu.back')}
                onClick={() => setView('root')}
                className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--foreground)]"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <span className="text-xs font-medium text-[var(--muted-foreground)]">{t('todos.settings.title')}</span>
            </div>
            {([
              ['tags', 'todos.settings.tags'],
              ['dueDate', 'todos.settings.dueDate'],
              ['priority', 'todos.settings.priority'],
              ['note', 'todos.settings.note'],
            ] as const).map(([field, labelKey]) => {
              const checked = prefs.details[field];
              return (
                <button
                  key={field}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={checked}
                  onClick={() => onUpdatePrefs({ details: { ...prefs.details, [field]: !checked } })}
                  className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--hover-bg)] focus-visible:bg-[var(--hover-bg)] focus-visible:outline-none"
                >
                  <span className="min-w-0 flex-1 truncate">{t(labelKey)}</span>
                  <CheckMark shown={checked} />
                </button>
              );
            })}
          </div>
        )}

      </div>
    </DropdownMenuContent>
  );
}

export { MENU_SURFACE_CLASS as TODO_LIST_MENU_SURFACE_CLASS };
