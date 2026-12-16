'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronRight, Type } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { describeError } from '@/lib/friendly-error-message';
import { toast } from '@/lib/toast';
import { ensureDownloadedFontRegistered } from '@features/preferences/public/font-api';
import { TypographyFontSwitcher } from '@shared/ui/typography-font-switcher';
import { FontSizeSwitcher } from '@shared/ui/font-size-switcher';
import { Popover, PopoverContent } from '@shared/ui/popover';
import { getTypographyFontId } from '@/lib/typography-font-mode';
import {
  useAgentMessageFontStore,
  type AgentMessageFontMode,
  type AgentMessageSizeMode,
} from '@features/agent/store/agent-message-font-store';

const SUBMENU_CLOSE_DELAY_MS = 160;

export function useAgentMessageFontSwitch() {
  const { t } = useI18n();
  const fontMode = useAgentMessageFontStore((state) => state.fontMode);
  const sizeMode = useAgentMessageFontStore((state) => state.sizeMode);
  const setFontMode = useAgentMessageFontStore((state) => state.setFontMode);
  const [downloadingMode, setDownloadingMode] = useState<Exclude<AgentMessageFontMode, 'standard'> | null>(null);
  const requestId = useRef(0);

  useEffect(() => () => {
    requestId.current += 1;
  }, []);

  async function selectFontMode(mode: AgentMessageFontMode) {
    const request = ++requestId.current;
    const fontId = getTypographyFontId(mode);
    setDownloadingMode(mode === 'standard' ? null : mode);

    try {
      if (mode !== 'standard') await ensureDownloadedFontRegistered(fontId);
      if (requestId.current !== request) return;
      setFontMode(mode);
    } catch (error) {
      if (requestId.current !== request) return;
      toast.error(describeError(error, t, 'preferences.format.fontDownloadFailed'));
    } finally {
      if (requestId.current === request) {
        setDownloadingMode(null);
      }
    }
  }

  return { fontMode, sizeMode, downloadingMode, selectFontMode };
}

export function AgentMessageTypographyMenu({
  fontMode,
  sizeMode,
  downloadingMode,
  onSelect,
  triggerClassName,
}: {
  fontMode: AgentMessageFontMode;
  sizeMode: AgentMessageSizeMode;
  downloadingMode: Exclude<AgentMessageFontMode, 'standard'> | null;
  onSelect: (mode: AgentMessageFontMode) => void;
  triggerClassName: string;
}) {
  const { t } = useI18n();
  const setSizeMode = useAgentMessageFontStore((state) => state.setSizeMode);
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);

  const cancelScheduledClose = () => {
    if (closeTimer.current !== null) clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const keepOpen = () => { cancelScheduledClose(); setOpen(true); };
  const scheduleClose = () => {
    cancelScheduledClose();
    closeTimer.current = setTimeout(() => { closeTimer.current = null; setOpen(false); }, SUBMENU_CLOSE_DELAY_MS);
  };
  useEffect(() => () => { if (closeTimer.current !== null) clearTimeout(closeTimer.current); }, []);
  useEffect(() => {
    if (open && focusFirst.current) {
      focusFirst.current = false;
      content.current?.querySelector<HTMLButtonElement>('button')?.focus();
    }
  }, [open]);

  return (
    <Popover open={open} onOpenChange={setOpen} anchorElement={anchor}>
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        className={`group flex w-full cursor-pointer items-center text-sm text-[var(--foreground)] focus-visible:bg-[var(--hover-bg)] ${triggerClassName}`}
        onMouseEnter={(event) => { setAnchor(event.currentTarget); keepOpen(); }}
        onMouseLeave={scheduleClose}
        onClick={(event) => { event.stopPropagation(); setAnchor(event.currentTarget); keepOpen(); }}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowRight') return;
          event.preventDefault();
          event.stopPropagation();
          focusFirst.current = true;
          setAnchor(event.currentTarget);
          if (open) content.current?.querySelector<HTMLButtonElement>('button')?.focus();
          keepOpen();
        }}
      >
        <Type aria-hidden="true" className="h-4 w-4 shrink-0" />
        <span className="flex-1 text-left">{t('agent.chat.messageTypography')}</span>
        <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-[var(--muted-foreground)] group-hover:text-[var(--foreground)]" />
      </button>
      <PopoverContent
        side="left"
        align="start"
        sideOffset={0}
        fitViewport
        scrollable={false}
        keepParentMenuOpen
        aria-label={t('agent.chat.messageTypography')}
        onMouseEnter={keepOpen}
        onMouseLeave={scheduleClose}
        className="w-[189px] rounded-xl p-1 !z-[151] shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]"
      >
        <div
          ref={content}
          role="menu"
          aria-label={t('agent.chat.messageTypography')}
          onKeyDown={(event) => {
            if (event.key === 'Escape' || event.key === 'ArrowLeft') {
              event.preventDefault();
              event.stopPropagation();
              cancelScheduledClose();
              setOpen(false);
              anchor?.focus();
            } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              event.stopPropagation();
              const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
              const next = items.indexOf(document.activeElement as HTMLButtonElement) + (event.key === 'ArrowDown' ? 1 : -1);
              items[(next + items.length) % items.length]?.focus();
            }
          }}
        >
          <TypographyFontSwitcher fontMode={fontMode} downloadingMode={downloadingMode} onSelect={onSelect} />
          <div role="separator" aria-hidden="true" className="mx-2 my-1 h-px bg-[var(--border)]" />
          <FontSizeSwitcher sizeMode={sizeMode} onSelect={setSizeMode} />
        </div>
      </PopoverContent>
    </Popover>
  );
}
