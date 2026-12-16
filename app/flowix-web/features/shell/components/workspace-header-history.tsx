import { useEffect, useId, useRef, useState } from 'react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@shared/ui/dropdown-menu';
import { TITLEBAR_POPOVER_STYLE } from '@shared/ui/popup-menu-styles';
import { DROPDOWN_DIVIDER_SKIN } from '@shared/ui/dropdown-divider';
import { navigateWorkspaceSession } from '@features/workspace/public/session-navigation-api';
import type { WorkspaceColumnId } from '@features/workspace/public/surface-api';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';
import { toast } from '@/lib/toast';

import { WorkspaceHeaderHistoryList } from './workspace-header-history-list';

export function WorkspaceHeaderHistory({ columnId, title }: { columnId: WorkspaceColumnId; title: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const popupId = useId();
  const popupRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  function setMenuOpen(value: boolean) {
    clearTimeout(timer.current);
    setOpen(value);
  }

  function scheduleOpen(value: boolean) {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen(value), value ? 250 : 160);
  }

  async function selectEntry(direction: 'back' | 'forward', entryId: string) {
    setMenuOpen(false);
    if (await navigateWorkspaceSession(columnId, direction, entryId) === false) {
      toast.error(t('document.titlebar.historyOpenFailed'));
    }
  }

  return <DropdownMenu open={open} onOpenChange={setMenuOpen} className="min-w-0">
    <DropdownMenuTrigger type="button" id={`${popupId}-trigger`}
      aria-label={t('document.titlebar.historyFor', { title })}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? popupId : undefined}
      onMouseEnter={() => scheduleOpen(true)} onMouseLeave={() => scheduleOpen(false)}
      onKeyDown={(event) => {
        if (!open || (event.key !== 'ArrowDown' && (event.key !== 'Tab' || event.shiftKey))) return;
        const firstEntry = popupRef.current?.querySelector('button');
        if (firstEntry) {
          event.preventDefault();
          firstEntry.focus();
        }
      }}
      className="block max-w-full truncate rounded px-1 text-left text-[var(--foreground)] transition-colors hover:bg-[var(--muted)] data-[state=open]:bg-[var(--muted)] [-webkit-app-region:no-drag]">
      {title}
    </DropdownMenuTrigger>
    <DropdownMenuContent scrollable={false}
      className={`flex max-h-[min(17.6rem,calc(100vh-3rem))] w-72 max-w-[calc(100vw-8px)] flex-col overflow-hidden p-0 text-sm ${TITLEBAR_POPOVER_STYLE}`}
      onMouseEnter={() => clearTimeout(timer.current)} onMouseLeave={() => scheduleOpen(false)}>
      <div role="dialog" id={popupId} ref={popupRef} aria-label={t('document.titlebar.history')} className="flex min-h-0 flex-col"
        onKeyDown={(event) => {
          if (event.key === 'Escape') document.getElementById(`${popupId}-trigger`)?.focus();
        }}>
        <h2 className="flex h-8 shrink-0 items-center px-3 text-xs text-[var(--muted-foreground)]">{t('document.titlebar.historyEntries')}</h2>
        <hr className={cn('mx-2', DROPDOWN_DIVIDER_SKIN)} />
        {open && <WorkspaceHeaderHistoryList columnId={columnId} onSelect={selectEntry} />}
      </div>
    </DropdownMenuContent>
  </DropdownMenu>;
}
