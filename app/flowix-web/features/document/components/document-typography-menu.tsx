'use client';

import { useEffect, useRef, useState } from 'react';
import { AlignHorizontalSpaceAround, ChevronRight, ListIndentIncrease, Type } from 'lucide-react';
import { Popover, PopoverContent } from '@shared/ui/popover';
import { FontSizeSwitcher, type FontSizeMode } from '@shared/ui/font-size-switcher';
import { useI18n } from '@/lib/i18n';
import {
  DOCUMENT_WIDTH_DEFAULT,
  DOCUMENT_WIDTH_FULL_THRESHOLD,
  DOCUMENT_WIDTH_MAX,
} from '@/lib/constants';
import { useEditorDocumentWidth, useEditorFirstLineIndent } from '@features/preferences/public/font-api';
import { EditorFontSwitcher } from './editor-font-switcher';
import type { TypographyFontMode } from '@/lib/typography-font-mode';

const SUBMENU_CLOSE_DELAY_MS = 160;

export function DocumentTypographyMenu({
  fontMode,
  downloadingMode,
  onSelectFont,
  fontSizeMode,
  onSelectFontSize,
  triggerClassName,
}: {
  fontMode: TypographyFontMode;
  downloadingMode: 'serif' | 'wenkai' | null;
  onSelectFont: (mode: TypographyFontMode) => void;
  fontSizeMode: FontSizeMode | null;
  onSelectFontSize: (mode: FontSizeMode) => void;
  triggerClassName: string;
}) {
  const { t, language } = useI18n();
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const content = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(false);
  const { documentWidth, setDocumentWidth } = useEditorDocumentWidth();
  const { firstLineIndent, setFirstLineIndent } = useEditorFirstLineIndent();
  const isFullWidth = documentWidth > DOCUMENT_WIDTH_FULL_THRESHOLD;
  const isFirstLineIndented = firstLineIndent === 2;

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
        className={`group flex w-full cursor-pointer text-sm text-[var(--foreground)] focus-visible:bg-[var(--hover-bg)] ${triggerClassName}`}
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
        <span className="flex-1 text-left">{t('document.typography.label')}</span>
        <ChevronRight aria-hidden="true" className="h-3.5 w-3.5 text-[var(--muted-foreground)] group-hover:text-[var(--foreground)]" />
      </button>
      <PopoverContent
        side="left"
        align="start"
        sideOffset={0}
        fitViewport
        scrollable={false}
        keepParentMenuOpen
        aria-label={t('document.typography.label')}
        onMouseEnter={keepOpen}
        onMouseLeave={scheduleClose}
        className="w-[208px] rounded-xl p-1 !z-[151] shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]"
      >
        <div
          ref={content}
          role="menu"
          aria-label={t('document.typography.label')}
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
          <EditorFontSwitcher
            fontMode={fontMode}
            downloadingMode={downloadingMode}
            onSelect={onSelectFont}
          />
          <div role="separator" aria-hidden="true" className="mx-2 my-1 h-px bg-[var(--border)]" />
          <FontSizeSwitcher sizeMode={fontSizeMode} onSelect={onSelectFontSize} />
          <div className="group mt-0.5 flex h-7 w-full items-center gap-2 rounded-lg px-2 text-sm text-[var(--foreground)]">
            <AlignHorizontalSpaceAround aria-hidden="true" className="h-4 w-4 shrink-0" />
            <div className="min-w-0 flex-1">{t('document.typography.width')}</div>
            <span aria-hidden="true" className="shrink-0 whitespace-nowrap text-[9px] leading-none text-[var(--muted-foreground)]">
              {t(isFullWidth ? 'document.typography.widthFull' : 'document.typography.widthDefault')}
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={isFullWidth}
              aria-label={t('document.typography.width')}
              onClick={() => { void setDocumentWidth(isFullWidth ? DOCUMENT_WIDTH_DEFAULT : DOCUMENT_WIDTH_MAX); }}
              className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${isFullWidth ? 'bg-[var(--primary)]' : 'bg-[var(--muted)]'}`}
            >
              <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-[var(--card)] shadow-sm transition-transform ${isFullWidth ? 'translate-x-4' : 'translate-x-0'}`} />
            </button>
          </div>
          {language === 'zh-CN' && (
            <div className="group mt-0.5 flex h-7 w-full items-center gap-2 rounded-lg px-2 text-sm text-[var(--foreground)]">
              <ListIndentIncrease aria-hidden="true" className="h-4 w-4 shrink-0" />
              <div className="min-w-0 flex-1">{t('document.typography.firstLineIndent')}</div>
              <button
                type="button"
                role="switch"
                aria-checked={isFirstLineIndented}
                aria-label={t('document.typography.firstLineIndent')}
                onClick={() => { void setFirstLineIndent(isFirstLineIndented ? 0 : 2); }}
                className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${isFirstLineIndented ? 'bg-[var(--primary)]' : 'bg-[var(--muted)]'}`}
              >
                <span className={`absolute left-0.5 top-0.5 h-4 w-4 rounded-full bg-[var(--card)] shadow-sm transition-transform ${isFirstLineIndented ? 'translate-x-4' : 'translate-x-0'}`} />
              </button>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
