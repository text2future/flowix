import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { SCORE_STAR_ROUNDED_PATH } from '@/lib/score-star-path';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover';
import type { TableScoreDisplayStyle } from './table-view-config';

function normalizedScore(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return Math.round(Math.max(0, value) * 100) / 100;
}

function displayNumber(value: number): string {
  return value.toFixed(2).replace(/\.0+$|(?<=\.[0-9])0$/, '');
}

function ScoreStarIcon({ filled = false }: { filled?: boolean }) {
  return <svg viewBox="2.7 2.2 18.6 18" aria-hidden="true" className="block h-full w-full">
    <path
      d={SCORE_STAR_ROUNDED_PATH}
      fill={filled ? 'var(--brand)' : 'color-mix(in srgb, var(--muted-foreground) 80%, transparent)'}
      stroke={filled ? 'var(--brand)' : 'color-mix(in srgb, var(--muted-foreground) 80%, transparent)'}
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.4"
    />
  </svg>;
}

export function TableScoreInput({ value, label, disabled, displayStyle = 'progress', maxValue = 100, onChange }: {
  value: unknown;
  label: string;
  disabled: boolean;
  displayStyle?: TableScoreDisplayStyle;
  maxValue?: number;
  onChange: (value: number | null) => void;
}) {
  const { t } = useI18n();
  const score = normalizedScore(value);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(score == null ? '' : String(score));
  const edited = useRef(false);

  useEffect(() => {
    if (!open) setDraft(score == null ? '' : String(score));
  }, [open, score]);

  useEffect(() => {
    if (disabled) {
      edited.current = false;
      setOpen(false);
    }
  }, [disabled]);

  const handleOpenChange = (nextOpen: boolean) => {
    if (disabled) return;
    if (nextOpen) {
      edited.current = false;
      setDraft(score == null ? '' : String(score));
      setOpen(true);
      return;
    }
    if (edited.current) {
      const raw = draft.trim();
      if (!raw) {
        if (score !== null) onChange(null);
      } else {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          const nextScore = Math.round(Math.max(0, Math.min(maxValue, parsed)) * 100) / 100;
          if (nextScore !== score) onChange(nextScore);
        }
      }
    }
    setOpen(false);
  };

  const normalized = score == null ? 0 : score / maxValue;
  const displayNumberValue = score == null ? '' : maxValue === 5 || maxValue === 10 ? displayNumber(score) : (normalized * 100).toFixed(2);
  const ariaLabel = `${label}: ${score == null ? '—' : `${displayNumberValue}${maxValue === 5 || maxValue === 10 ? `/${maxValue}` : '%'}`}`;
  const fillStar = (index: number) => score == null ? 0 : Math.max(0, Math.min(1, normalized * 5 - index));
  const stars = <span className="grid h-3.5 w-[78px] shrink-0 grid-cols-5 gap-x-0.5" aria-hidden="true">
    {Array.from({ length: 5 }, (_, index) => {
      const fill = fillStar(index);
      return <span key={index} className="relative h-3.5 w-3.5">
        <ScoreStarIcon />
        <span className="absolute inset-0" style={{ clipPath: `inset(0 ${100 - fill * 100}% 0 0)` }}>
          <ScoreStarIcon filled />
        </span>
      </span>;
    })}
  </span>;

  return <Popover open={disabled ? false : open} onOpenChange={handleOpenChange} cellPopup>
    <PopoverTrigger asChild anchorToCell>
      <button
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        title={ariaLabel}
        className="multidimensional-table__text-value flex min-h-8 w-full min-w-0 items-center gap-1.5 border-0 bg-transparent px-0 py-1 text-left text-sm disabled:cursor-not-allowed"
      >
        {displayStyle === 'progress' ? score == null ? null : <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span
            role="progressbar"
            aria-label={ariaLabel}
            aria-valuemin={0}
            aria-valuemax={maxValue}
            aria-valuenow={score}
            className="h-1.5 min-w-4 flex-1 overflow-hidden rounded-full bg-[var(--muted)]"
          >
            <span className="block h-full rounded-full bg-[var(--brand)] transition-[width]" style={{ width: `${Math.max(0, Math.min(100, normalized * 100))}%` }} />
          </span>
          <span className="shrink-0 tabular-nums text-sm text-[var(--muted-foreground)]">{displayNumberValue}</span>
        </span> : <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {stars}
          {score != null && <span className="shrink-0 tabular-nums text-sm text-[var(--muted-foreground)]">{displayNumberValue}</span>}
        </span>}
      </button>
    </PopoverTrigger>
    <PopoverContent
      align="start"
      side="bottom"
      sideOffset={4}
      className="multidimensional-table__field-editor-popover !z-[170] w-56"
      style={{ maxWidth: 'calc(100vw - 8px)' }}
    >
      <div className="space-y-2 p-1">
        <div className="flex items-center gap-2">
          <input
            autoFocus
            type="range"
            min={0}
            max={maxValue}
            step={0.01}
            value={draft === '' ? 0 : Math.max(0, Math.min(maxValue, Number(draft) || 0))}
            disabled={disabled}
            aria-label={t('editor.table.scoreInput')}
            onChange={(event) => { edited.current = true; setDraft(event.target.value); }}
            className="min-w-0 flex-1 accent-[var(--brand)]"
          />
          <input
            type="number"
            min={0}
            max={maxValue}
            step={0.01}
            value={draft}
            disabled={disabled}
            aria-label={t('editor.table.scoreInput')}
            onChange={(event) => { edited.current = true; setDraft(event.target.value); }}
            className="h-8 w-16 rounded-lg border border-[var(--border)] bg-transparent px-2 text-right text-sm tabular-nums outline-none focus-visible:border-[var(--input-ring)]"
          />
        </div>
        <div className="text-right text-xs text-[var(--muted-foreground)]">{t('editor.table.scoreInput')}</div>
      </div>
    </PopoverContent>
  </Popover>;
}
