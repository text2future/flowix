'use client';

import { useRef, useState, useEffect, type ReactNode } from 'react';
import { ChevronRight, Plus, X } from 'lucide-react';
import { PropertyPresetMenu as TablePresetMenu } from '@features/document/public/property-preset-menu-api';
import type { PropertyPreset } from '@features/document/public/property-model-api';
export { PropertyPresetMenu as TablePresetMenu } from '@features/document/public/property-preset-menu-api';
import { createPropertySvgIcon } from '@features/document/public/property-type-icon-api';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover';
import { POPUP_SEPARATOR_CLASS } from '@shared/ui/popup-separator';
import type { I18nKey } from '@/lib/i18n';
import type { PropertyIconKind, PropertyKind } from '@/lib/property-types';
import { createUuidV7, type TableField, type TableFieldOption, type TableFieldType } from './model';
import { TableFieldList } from './table-field-list';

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

interface TableFieldHeaderProps {
  field: TableField;
  label: string;
  trailingLabel?: string;
  isPresetAdded?: (preset: PropertyPreset) => boolean;
  onRemovePreset?: (preset: PropertyPreset) => void;
  compact?: boolean;
  hideTypeIcon?: boolean;
  readOnly?: boolean;
  systemPreset?: boolean;
  datasetMenu?: (onOpenChange: (open: boolean) => void) => ReactNode;
  wrap?: boolean;
  onWrapChange?: (wrap: boolean) => void;
  onInsertColumn?: (button: HTMLButtonElement, side: 'left' | 'right') => void;
  saving: boolean;
  open: boolean;
  focusOptionId?: string | null;
  onOptionFocusHandled?: (optionId: string) => void;
  pendingOption?: TableFieldOption | null;
  typeChoices: TableFieldType[];
  customPresets: PropertyPreset[];
  systemPresets: PropertyPreset[];
  t: (key: I18nKey) => string;
  typeLabel: (type: PropertyKind | 'primary') => string;
  typeIconKind: (type: TableFieldType) => PropertyIconKind;
  onOpenChange: (open: boolean) => void;
  onSaveEdits: (field: TableField, name: string, options: TableFieldOption[]) => Promise<boolean>;
  onChangeType: (field: TableField, type: TableFieldType, options: TableFieldOption[]) => Promise<boolean>;
  onApplyPreset: (field: TableField, preset: PropertyPreset) => Promise<boolean>;
  onDelete?: (field: TableField) => Promise<boolean>;
  onManagePresets: () => void;
  onHide?: (field: TableField) => void | Promise<void>;
}

export function TableFieldHeader({
  field,
  label,
  trailingLabel,
  isPresetAdded,
  onRemovePreset,
  compact = false,
  hideTypeIcon = false,
  readOnly = false,
  systemPreset = false,
  datasetMenu,
  wrap,
  onWrapChange,
  onInsertColumn,
  saving,
  open,
  focusOptionId,
  onOptionFocusHandled,
  pendingOption,
  typeChoices,
  customPresets,
  systemPresets,
  t,
  typeLabel,
  typeIconKind,
  onOpenChange,
  onSaveEdits,
  onChangeType,
  onApplyPreset,
  onDelete,
  onManagePresets,
  onHide,
}: TableFieldHeaderProps) {
  const [propertyKeyDraft, setPropertyKeyDraft] = useState(label);
  const [optionsDraft, setOptionsDraft] = useState<TableFieldOption[]>(() => [
    ...(field.options ?? []),
    ...(open && pendingOption ? [pendingOption] : []),
  ]);
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);
  const [presetMenuOpen, setPresetMenuOpen] = useState(false);
  const [datasetMenuOpen, setDatasetMenuOpen] = useState(false);
  const wasOpenRef = useRef(open);
  const skipSaveOnCloseRef = useRef(false);
  const submittedDraftRef = useRef<string | null>(null);
  const mountedRef = useRef(false);
  const saveDraft = (name = propertyKeyDraft, options = optionsDraft) => {
    if (readOnly) return;
    // Focusing an unchanged input must not start a write before a drag.
    if (name === label && JSON.stringify(options) === JSON.stringify(field.options ?? [])) return;
    const signature = JSON.stringify([name, options]);
    if (submittedDraftRef.current === signature) return;
    submittedDraftRef.current = signature;
    void onSaveEdits(field, name, options).then((saved) => {
      if (!saved && submittedDraftRef.current === signature) submittedDraftRef.current = null;
    });
  };
  const disappearRef = useRef({ open, saveDraft });
  disappearRef.current = { open, saveDraft };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      // Parent popovers may disappear without delivering a child close event.
      // Defer to distinguish actual unmounts from Strict Mode's effect replay.
      queueMicrotask(() => {
        if (!mountedRef.current && disappearRef.current.open && !skipSaveOnCloseRef.current) {
          disappearRef.current.saveDraft();
        }
      });
    };
  }, []);

  useEffect(() => {
    if (wasOpenRef.current === open) return;
    wasOpenRef.current = open;
    setTypeMenuOpen(false);
    setPresetMenuOpen(false);
    setDatasetMenuOpen(false);
    if (open) {
      submittedDraftRef.current = null;
      setPropertyKeyDraft(label);
      setOptionsDraft([...(field.options ?? []), ...(pendingOption ? [pendingOption] : [])]);
      return;
    }
    const skipSave = skipSaveOnCloseRef.current;
    skipSaveOnCloseRef.current = false;
    if (!skipSave) {
      if (readOnly) return;
      disappearRef.current.saveDraft();
    }
  }, [field, label, open, optionsDraft, pendingOption, propertyKeyDraft, readOnly]);

  const handleOpenChange = (nextOpen: boolean) => {
    // The dataset menu can unmount this editor in the same outside-click event.
    // Submit before notifying the parent instead of waiting for the close effect.
    if (!nextOpen && wasOpenRef.current) {
      wasOpenRef.current = false;
      if (!skipSaveOnCloseRef.current && !readOnly) {
        saveDraft();
      }
      skipSaveOnCloseRef.current = false;
    }
    setTypeMenuOpen(false);
    setPresetMenuOpen(false);
    setDatasetMenuOpen(false);
    if (nextOpen) {
      setPropertyKeyDraft(label);
      setOptionsDraft(field.options ?? []);
    }
    onOpenChange(nextOpen);
  };

  const closeMenu = () => {
    skipSaveOnCloseRef.current = true;
    setTypeMenuOpen(false);
    setPresetMenuOpen(false);
    setDatasetMenuOpen(false);
    onOpenChange(false);
  };

  const submitName = async () => {
    if (await onSaveEdits(field, propertyKeyDraft, optionsDraft)) closeMenu();
  };

  const selectPreset = async (preset: PropertyPreset) => {
    setPresetMenuOpen(false);
    setDatasetMenuOpen(false);
    if (await onApplyPreset(field, preset)) closeMenu();
  };

  const deleteField = async () => {
    if (onDelete && await onDelete(field)) closeMenu();
  };

  const hideField = async () => {
    if (!onHide || !await onSaveEdits(field, propertyKeyDraft, optionsDraft)) return;
    await onHide(field);
    closeMenu();
  };

  const managePresets = async () => {
    if (!await onSaveEdits(field, propertyKeyDraft, optionsDraft)) return;
    onManagePresets();
    closeMenu();
  };

  const changeType = async (type: TableFieldType) => {
    setTypeMenuOpen(false);
    const nextOptions = type === 'Select' || type === 'MultiSelect'
      ? type === field.type || field.options?.length
        ? field.options ?? []
        : ['选项 1', '选项 2', '选项 3'].map((label) => ({ id: `opt_${createUuidV7()}`, label }))
      : [];
    if (await onChangeType(field, type, nextOptions)) setOptionsDraft(nextOptions);
  };

  return <Popover open={open} onOpenChange={handleOpenChange}>
    <PopoverTrigger asChild>
      <button type="button" disabled={saving} title={label} aria-label={`编辑属性 ${label}`} className={compact
        ? `flex h-8 w-full min-w-0 max-w-full flex-1 items-center ${trailingLabel ? 'gap-0.5' : 'gap-1.5'} overflow-hidden rounded-lg pl-0.5 pr-1 text-left text-sm text-[var(--foreground)] hover:bg-[var(--hover-bg)] disabled:opacity-50`
        : 'multidimensional-table__cell-content multidimensional-table__header-trigger group flex min-h-9 min-w-0 items-center gap-x-1.5 text-left text-[var(--muted-foreground)] transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] data-[state=open]:bg-[var(--muted)] disabled:cursor-not-allowed disabled:opacity-60'}>
        {!hideTypeIcon && <FieldTypeIcon kind={typeIconKind(field.type)} title={typeLabel(field.type)} compact={compact} />}
        {compact && trailingLabel && <span className={`inline-flex shrink-0 items-center rounded-md border border-[var(--border)] bg-[var(--muted)] px-1 ${trailingLabel === '只读' ? 'py-0 leading-4' : 'py-px'} text-xs font-normal text-[var(--muted-foreground)]`}>{trailingLabel}</span>}
        <span className={compact ? `block min-w-0 ${trailingLabel ? '' : 'flex-1'} overflow-hidden text-ellipsis whitespace-nowrap` : 'min-w-0 overflow-hidden text-ellipsis whitespace-nowrap'}>{label}</span>
      </button>
    </PopoverTrigger>
    <PopoverContent scrollable anchorSelector={compact ? '[data-table-field-item]' : undefined} align="start" side={compact ? 'right' : 'bottom'} sideOffset={0} fitViewport style={{ zIndex: 160 }} ignorePopoverOutside={typeMenuOpen || presetMenuOpen || datasetMenuOpen} ignoreSelectOutside={field.type === 'primary'} className="max-h-[min(70vh,420px)] w-[213px] p-1.5 max-w-[calc(100vw-16px)] rounded-xl shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]">
      <TableFieldEditorForm
        name={propertyKeyDraft}
        onNameChange={setPropertyKeyDraft}
        nameDisabled={readOnly || systemPreset}
        onNameSubmit={() => { void submitName(); }}
        type={field.type}
        typeChoices={typeChoices}
        onTypeChange={(type) => { void changeType(type); }}
        typeDisabled={field.type === 'primary' || readOnly || systemPreset}
        typeMenuOpen={typeMenuOpen}
        onTypeMenuOpenChange={(nextOpen) => {
          setTypeMenuOpen(nextOpen);
          if (nextOpen) setPresetMenuOpen(false);
        }}
        options={optionsDraft}
        onOptionsChange={setOptionsDraft}
        onDraftCommit={saveDraft}
        focusOptionId={focusOptionId}
        onOptionFocusHandled={onOptionFocusHandled}
        customPresets={customPresets}
        systemPresets={systemPresets}
        presetMenuOpen={presetMenuOpen}
        onPresetMenuOpenChange={(nextOpen) => {
          setPresetMenuOpen(nextOpen);
          if (nextOpen) setTypeMenuOpen(false);
        }}
        afterFooter={<>
          {onInsertColumn && <>
            <button type="button" disabled={saving || field.type === 'primary'} onClick={(event) => onInsertColumn(event.currentTarget, 'left')} className="flex h-8 w-full items-center rounded-lg px-1.5 text-left text-sm hover:bg-[var(--hover-bg)] disabled:cursor-default disabled:opacity-50">在左侧增加列</button>
            <button type="button" disabled={saving} onClick={(event) => onInsertColumn(event.currentTarget, 'right')} className="flex h-8 w-full items-center rounded-lg px-1.5 text-left text-sm hover:bg-[var(--hover-bg)] disabled:cursor-default disabled:opacity-50">在右侧增加列</button>
          </>}
          {onWrapChange && <button type="button" role="switch" aria-checked={Boolean(wrap)} disabled={saving} onClick={() => onWrapChange(!wrap)} className="flex h-8 w-full items-center justify-between rounded-lg px-1.5 text-left text-sm hover:bg-[var(--hover-bg)] disabled:opacity-50">
            <span>自动换行</span>
            <span aria-hidden="true" className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${wrap ? 'bg-[var(--editor-primary)]' : 'bg-[var(--editor-muted-background)]'}`}>
              <span className={`absolute left-0.5 top-0.5 h-3 w-3 rounded-full bg-[var(--editor-card-background)] shadow-sm transition-transform ${wrap ? 'translate-x-3' : 'translate-x-0'}`} />
            </span>
          </button>}
        </>}
        actionFooter={open && datasetMenu?.(setDatasetMenuOpen)}
        primaryActionsDisabled={field.type === 'primary' && !compact}
        showPresetMenu={false}
        showOptions={!readOnly}
        isPresetAdded={isPresetAdded}
        onSelectPreset={(preset) => void selectPreset(preset)}
        onRemovePreset={onRemovePreset}
        onManagePresets={() => { void managePresets(); }}
        onHide={onHide ? () => { void hideField(); } : undefined}
        onDelete={onDelete && field.type !== 'primary' && (!readOnly || trailingLabel === '预设') ? () => void deleteField() : undefined}
        disabled={saving}
        t={t}
        typeLabel={typeLabel}
        typeIconKind={typeIconKind}
      />
    </PopoverContent>
  </Popover>;
}
