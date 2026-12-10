'use client';

import { useRef, useState, useEffect, type ReactNode } from 'react';
import { ChevronRight, Plus, X } from 'lucide-react';
import { PropertyPresetMenu as TablePresetMenu } from '../components/property-preset-menu';
import type { PropertyPreset } from './presets';
import { createPropertySvgIcon } from './property-type-icon';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover';
import { POPUP_SEPARATOR_CLASS } from '@shared/ui/popup-separator';
import { TableFieldList } from '@shared/ui/table-field-list';
import { createUuidV7 } from '@features/collection/public/model-api';
import type { NoteFilterFieldType as TableFieldType } from '@features/collection/public/note-filter-api';
import type { I18nKey } from '@/lib/i18n';
import type { PropertyIconKind, PropertyKind } from '@/lib/property-types';
type TableFieldOption = { id: string; label: string };
type TableScoreDisplayStyle = 'progress' | 'stars';

export function FieldTypeIcon({ kind, title, compact = false }: { kind: PropertyIconKind; title: string; compact?: boolean }) {
  const hostRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const icon = createPropertySvgIcon(kind);
    hostRef.current?.replaceChildren(icon);
    return () => icon.remove();
  }, [kind]);

  return <span ref={hostRef} title={title} aria-hidden="true" className={`inline-flex ${compact ? 'h-4 w-4' : 'h-5 w-5'} shrink-0 items-center justify-center text-[var(--muted-foreground)]`} />;
}

export interface TableFieldEditorFormProps {
  name: string;
  onNameChange: (name: string) => void;
  nameDisabled?: boolean;
  /** 名称输入框的 placeholder / aria-label，默认「名称」。 */
  namePlaceholder?: string;
  onNameSubmit?: () => void;
  type: TableFieldType;
  typeChoices: TableFieldType[];
  onTypeChange: (type: TableFieldType) => void;
  typeDisabled?: boolean;
  typeMenuOpen: boolean;
  onTypeMenuOpenChange: (open: boolean) => void;
  options: TableFieldOption[];
  onOptionsChange: (options: TableFieldOption[]) => void;
  onDraftCommit?: (name: string, options: TableFieldOption[]) => void;
  focusOptionId?: string | null;
  onOptionFocusHandled?: (optionId: string) => void;
  customPresets: PropertyPreset[];
  systemPresets: PropertyPreset[];
  presetMenuOpen: boolean;
  onPresetMenuOpenChange: (open: boolean) => void;
  afterFooter?: ReactNode;
  actionFooter?: ReactNode;
  primaryActionsDisabled?: boolean;
  showPresetMenu?: boolean;
  showOptions?: boolean;
  scoreDisplay?: TableScoreDisplayStyle;
  onScoreDisplayChange?: (style: TableScoreDisplayStyle) => void;
  scoreMax?: number;
  onScoreMaxChange?: (max: number) => void;
  isPresetAdded?: (preset: PropertyPreset) => boolean;
  onSelectPreset: (preset: PropertyPreset) => void;
  onRemovePreset?: (preset: PropertyPreset) => void;
  onManagePresets: () => void;
  onHide?: () => void;
  onDelete?: () => void;
  disabled?: boolean;
  t: (key: I18nKey) => string;
  typeLabel: (type: PropertyKind | 'primary') => string;
  typeIconKind: (type: TableFieldType) => PropertyIconKind;
}

export function TableFieldEditorForm({
  name,
  onNameChange,
  nameDisabled = false,
  namePlaceholder = '名称',
  onNameSubmit,
  type,
  typeChoices,
  onTypeChange,
  typeDisabled = false,
  typeMenuOpen,
  onTypeMenuOpenChange,
  options,
  onOptionsChange,
  onDraftCommit,
  focusOptionId,
  onOptionFocusHandled,
  customPresets,
  systemPresets,
  presetMenuOpen,
  onPresetMenuOpenChange,
  afterFooter,
  actionFooter,
  primaryActionsDisabled = false,
  showPresetMenu = true,
  showOptions = true,
  scoreDisplay = 'progress',
  onScoreDisplayChange,
  scoreMax = 100,
  onScoreMaxChange,
  isPresetAdded,
  onSelectPreset,
  onRemovePreset,
  onManagePresets,
  onHide,
  onDelete,
  disabled = false,
  t,
  typeLabel,
  typeIconKind,
}: TableFieldEditorFormProps) {
  const supportsOptions = type === 'Select' || type === 'MultiSelect';
  const [scoreMaxDraft, setScoreMaxDraft] = useState('');
  useEffect(() => {
    setScoreMaxDraft([5, 10, 100].includes(scoreMax) ? '' : String(scoreMax));
  }, [scoreMax]);
  return <div className="space-y-1">
    <input
      autoFocus
      value={name}
      disabled={nameDisabled || disabled}
      onChange={(event) => onNameChange(event.target.value)}
      onBlur={() => onDraftCommit?.(name, options)}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || !onNameSubmit) return;
        event.preventDefault();
        onNameSubmit();
      }}
      aria-label={namePlaceholder}
      placeholder={namePlaceholder}
      className="h-8 w-full rounded-lg border border-[var(--border)] bg-transparent px-3 text-sm outline-none placeholder:text-[var(--input-placeholder)] focus-visible:border-[var(--input-ring)] disabled:opacity-50"
    />
    <Popover open={typeMenuOpen} onOpenChange={onTypeMenuOpenChange}>
      <PopoverTrigger asChild>
        <button type="button" disabled={typeDisabled || disabled} className="flex h-8 w-full items-center justify-between rounded-lg px-1.5 text-left text-sm hover:bg-[var(--hover-bg)] hover:text-[var(--foreground)] data-[state=open]:bg-[var(--hover-bg)] data-[state=open]:text-[var(--foreground)] disabled:cursor-not-allowed disabled:opacity-50">
          <span>类型</span>
          <span className="flex min-w-0 items-center gap-0 text-[var(--muted-foreground)]">
            <span className="truncate">{typeLabel(type)}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          </span>
        </button>
      </PopoverTrigger>
      <PopoverContent scrollable side="left" align="start" sideOffset={0} ignoreSelectOutside={false} fitViewport style={{ zIndex: 170 }} className="max-h-[min(70vh,420px)] w-[180px] max-w-[calc(100vw-16px)] rounded-xl p-1 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]">
        <div className="space-y-1">
          {typeChoices.map((choice) => <button
            key={choice}
            type="button"
            disabled={disabled}
            aria-pressed={type === choice}
            onClick={() => {
              onTypeChange(choice);
              onTypeMenuOpenChange(false);
            }}
            className={`flex h-8 w-full items-center gap-1.5 rounded-lg px-2 text-left text-sm hover:bg-[var(--hover-bg)] disabled:opacity-50 ${type === choice ? 'bg-[var(--muted)] text-[var(--foreground)]' : ''}`}
          >
            <FieldTypeIcon kind={typeIconKind(choice)} title={typeLabel(choice)} />
            <span className="truncate">{typeLabel(choice)}</span>
          </button>)}
        </div>
      </PopoverContent>
    </Popover>
    {showPresetMenu && <TablePresetMenu
      triggerLabel="选择属性"
      customGroupLabel={t('preferences.documentProperties.group.mine')}
      customPresets={customPresets}
      systemPresets={systemPresets}
      disabled={disabled}
      open={presetMenuOpen}
      onOpenChange={onPresetMenuOpenChange}
      t={t}
      onSelect={onSelectPreset}
      onRemove={onRemovePreset}
      isAdded={isPresetAdded}
      onManage={onManagePresets}
    />}
    {type === 'Score' && onScoreDisplayChange && <div className="px-1.5 py-1">
      <p className="agent-conversation__codex-settings-title px-0">{t('editor.table.scoreDisplay')}</p>
      <div className="grid grid-cols-2 gap-1">
        {([
          ['progress', 'editor.table.scoreStyleProgress'],
          ['stars', 'editor.table.scoreStyleStars'],
        ] as const).map(([style, labelKey]) => <button
          key={style}
          type="button"
          aria-pressed={scoreDisplay === style}
          disabled={disabled}
          onClick={() => onScoreDisplayChange(style)}
          className={`h-8 rounded-lg px-2 text-sm hover:bg-[var(--hover-bg)] disabled:opacity-50 ${scoreDisplay === style ? 'bg-[var(--muted)] text-[var(--foreground)]' : 'text-[var(--muted-foreground)]'}`}
        >{t(labelKey)}</button>)}
      </div>
    </div>}
    {type === 'Score' && onScoreMaxChange && <div className="px-1.5 py-1">
      <p className="agent-conversation__codex-settings-title px-0">满值</p>
      <div className="grid grid-cols-2 gap-1">
        {([5, 10, 100] as const).map((max) => <button
          key={max}
          type="button"
          aria-pressed={scoreMax === max}
          disabled={disabled}
          onClick={() => onScoreMaxChange(max)}
          className={`h-8 rounded-lg px-2 text-sm hover:bg-[var(--hover-bg)] disabled:opacity-50 ${scoreMax === max ? 'bg-[var(--muted)] text-[var(--foreground)]' : 'text-[var(--muted-foreground)]'}`}
        >{max}</button>)}
        <input
          type="number"
          min={1}
          max={1_000_000}
          step={1}
          value={scoreMaxDraft}
          disabled={disabled}
          aria-label="自定义满值（1 到 1000000）"
          placeholder="自定义"
          aria-pressed={![5, 10, 100].includes(scoreMax)}
          onChange={(event) => setScoreMaxDraft(event.target.value)}
          onBlur={() => {
            const next = Number(scoreMaxDraft);
            if (Number.isInteger(next) && next >= 1 && next <= 1_000_000 && next !== scoreMax) onScoreMaxChange(next);
          }}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          className={`h-8 min-w-0 rounded-lg border border-[var(--border)] bg-transparent px-2 text-right text-sm tabular-nums outline-none placeholder:text-center placeholder:text-[var(--muted-foreground)] focus-visible:border-[var(--input-ring)] disabled:opacity-50 ${![5, 10, 100].includes(scoreMax) ? 'bg-[var(--muted)] text-[var(--foreground)]' : ''}`}
        />
      </div>
    </div>}
    {showOptions && supportsOptions && <div>
      <p className="agent-conversation__codex-settings-title px-2">选项</p>
      <TableFieldList
        ids={options.map((option) => option.id)}
        disabled={disabled}
        itemTypeLabel="选项"
        rowHover={false}
        label={(id) => options.find((option) => option.id === id)?.label || '未命名选项'}
        onReorder={(ids) => {
          const nextOptions = ids.map((id) => options.find((option) => option.id === id)!);
          onOptionsChange(nextOptions);
          onDraftCommit?.(name, nextOptions);
        }}
        renderField={(id) => {
          const index = options.findIndex((option) => option.id === id);
          const option = options[index];
          return <div className="flex min-w-0 items-center gap-1">
          <input
            value={option.label}
            autoFocus={option.id === focusOptionId}
            onFocus={(event) => {
              if (option.id !== focusOptionId) return;
              event.currentTarget.select();
              onOptionFocusHandled?.(option.id);
            }}
            disabled={disabled}
            onChange={(event) => onOptionsChange(options.map((item) => item.id === option.id ? { ...item, label: event.target.value } : item))}
            onBlur={() => onDraftCommit?.(name, options)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              onOptionsChange([...options, { id: `opt_${createUuidV7()}`, label: '' }]);
            }}
            placeholder={`选项 ${index + 1}`}
            aria-label={`选项 ${index + 1}`}
            className="h-8 min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-transparent px-1.5 text-sm outline-none disabled:opacity-50"
          />
          <button
            type="button"
            aria-label={`删除选项 ${index + 1}`}
            title="删除选项"
            disabled={disabled}
            onClick={() => onOptionsChange(options.filter((item) => item.id !== option.id))}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--destructive)] disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          </div>;
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => onOptionsChange([...options, { id: `opt_${createUuidV7()}`, label: '' }])}
        className="mt-1.5 flex h-7 w-full items-center gap-1.5 rounded-lg px-2 text-left text-xs text-[var(--muted-foreground)] hover:text-[var(--foreground)] disabled:opacity-50"
      >
        <Plus className="h-3.5 w-3.5" aria-hidden="true" />添加选项
      </button>
    </div>}
    {afterFooter}
    {(onHide || onDelete || actionFooter || primaryActionsDisabled) && <div>
      <div role="separator" aria-hidden="true" className={POPUP_SEPARATOR_CLASS} />
      {actionFooter}
      {(onHide || primaryActionsDisabled) && <button type="button" aria-label="隐藏此列" title="隐藏此列" disabled={disabled || primaryActionsDisabled} onClick={onHide} className="flex h-8 w-full min-w-0 items-center justify-between gap-3 rounded-lg px-1.5 text-left text-sm hover:bg-[var(--hover-bg)] disabled:cursor-default disabled:opacity-50">
        隐藏
      </button>}
      {(onDelete || primaryActionsDisabled) && <button type="button" aria-label="删除属性" title="删除属性" disabled={disabled || primaryActionsDisabled} onClick={onDelete} className="flex min-h-8 w-full min-w-0 flex-col items-start justify-center rounded-lg px-1.5 py-1 text-left text-sm hover:bg-[var(--hover-bg)] hover:text-[var(--destructive)] disabled:cursor-default disabled:opacity-50">
        <span>删除属性</span>
      </button>}
    </div>}
  </div>;
}
