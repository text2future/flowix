'use client';

import { Type } from 'lucide-react';
import { useI18n } from '@/lib/i18n';

export const FONT_SIZE_MODES = ['small', 'medium', 'large'] as const;
export type FontSizeMode = (typeof FONT_SIZE_MODES)[number];
const FONT_SIZE_MODE_LABELS: Record<FontSizeMode, string> = { small: 'S', medium: 'M', large: 'L' };

export function FontSizeSwitcher({
  sizeMode,
  onSelect,
}: {
  sizeMode: FontSizeMode | null;
  onSelect: (mode: FontSizeMode) => void;
}) {
  const { t } = useI18n();
  const selectedMode = sizeMode ?? 'medium';

  return (
    <div className="group flex h-7 w-full items-center gap-2 rounded-lg px-2 text-sm text-[var(--foreground)]">
      <Type aria-hidden="true" className="h-4 w-4 shrink-0" />
      <span className="min-w-0 flex-1">{t('agent.chat.messageFontSize')}</span>
      <div role="group" aria-label={t('agent.chat.messageFontSize')} className="flex h-5 shrink-0 items-center gap-0.5 rounded-full bg-[var(--muted)] p-0.5">
        {FONT_SIZE_MODES.map((mode) => {
          const active = selectedMode === mode;
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={active}
              onClick={(event) => {
                event.stopPropagation();
                onSelect(mode);
              }}
              className={`grid size-4 place-items-center rounded-full text-[11px] leading-none transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--ring)] ${active ? 'bg-[var(--card)] font-medium text-[var(--foreground)] shadow-sm' : 'text-[var(--muted-foreground)] hover:text-[var(--foreground)]'}`}
            >
              {FONT_SIZE_MODE_LABELS[mode]}
            </button>
          );
        })}
      </div>
    </div>
  );
}
