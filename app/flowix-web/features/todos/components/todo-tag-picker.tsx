'use client';

import { Check, Plus, X } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import type { TodoTag } from '@platform/tauri/client';

interface TodoTagPickerProps {
  tags: TodoTag[];
  selectedTagIds: string[];
  onToggleTag: (tagId: string) => void;
  /** Opens the add-tag dialog (creates a tag and attaches it to the current todo). */
  onAddTag: () => void;
  onDeleteTag: (tagId: string) => void;
  /** Renders as a section inside an existing popover instead of a standalone card. */
  embedded?: boolean;
}

export function TodoTagPicker({
  tags,
  selectedTagIds,
  onToggleTag,
  onAddTag,
  onDeleteTag,
  embedded = false,
}: TodoTagPickerProps) {
  const { t } = useI18n();
  const selected = new Set(selectedTagIds);

  return (
    <div
      role="dialog"
      aria-label={t('todos.tags.manage')}
      className={embedded
        ? 'w-full'
        : 'mt-1 w-full rounded-xl border border-[var(--border-popup,var(--border))] bg-[var(--background)] p-1.5'}
    >
      {tags.length === 0 ? (
        <p className="px-2 py-2 text-xs text-[var(--muted-foreground)]">{t('todos.tags.empty')}</p>
      ) : (
        <ul className="max-h-48 space-y-0.5 overflow-y-auto">
          {tags.map((tag) => {
            const active = selected.has(tag.id);
            const deleteLabel = t('todos.tags.deleteTag', { name: tag.name });
            return (
              <li key={tag.id} className="flex items-center gap-0.5">
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={active}
                  onClick={() => onToggleTag(tag.id)}
                  className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg px-2 text-left text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--hover-bg)] focus-visible:bg-[var(--hover-bg)] focus-visible:outline-none"
                >
                  <span
                    className={cn(
                      'flex h-4 w-4 shrink-0 items-center justify-center rounded border',
                      active
                        ? 'border-[var(--brand)] bg-[var(--brand)] text-[var(--primary-foreground)]'
                        : 'border-[var(--border)]',
                    )}
                  >
                    {active && <Check className="h-3 w-3" aria-hidden="true" />}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{tag.name}</span>
                </button>
                <button
                  type="button"
                  aria-label={deleteLabel}
                  title={deleteLabel}
                  onClick={() => onDeleteTag(tag.id)}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--muted-foreground)] transition-colors hover:bg-[var(--hover-bg)] hover:text-[var(--foreground)] focus-visible:bg-[var(--hover-bg)] focus-visible:outline-none"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div role="separator" aria-hidden="true" className="mx-2 my-1 h-px bg-[var(--border)]" />
      <button
        type="button"
        role="menuitem"
        onClick={onAddTag}
        className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-sm text-[var(--foreground)] transition-colors hover:bg-[var(--hover-bg)] focus-visible:bg-[var(--hover-bg)] focus-visible:outline-none"
      >
        <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
        <span>{t('todos.tags.add')}</span>
      </button>
    </div>
  );
}
