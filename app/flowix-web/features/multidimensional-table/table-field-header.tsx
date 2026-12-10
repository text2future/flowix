'use client';

import { useRef, useState, useEffect, type ReactNode } from 'react';
import { FieldTypeIcon, TableFieldEditorForm } from '@features/document/public/table-field-editor-api';
export { FieldTypeIcon, TableFieldEditorForm } from '@features/document/public/table-field-editor-api';
import { Check } from 'lucide-react';
import type { PropertyPreset } from '@features/document/public/property-model-api';
export { PropertyPresetMenu as TablePresetMenu } from '@features/document/public/property-preset-menu-api';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover';
import type { I18nKey } from '@/lib/i18n';
import type { PropertyIconKind, PropertyKind } from '@/lib/property-types';
import { createUuidV7, type TableField, type TableFieldOption, type TableFieldType } from './model';
import type { TableScoreDisplayStyle } from './table-view-config';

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
  scoreDisplay?: TableScoreDisplayStyle;
  onScoreDisplayChange?: (style: TableScoreDisplayStyle) => void;
  scoreMax?: number;
  onScoreMaxChange?: (max: number) => void;
  grouped?: boolean;
  onGroupChange?: () => void;
  onInsertColumn?: (side: 'left' | 'right') => void;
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
  scoreDisplay = 'progress',
  onScoreDisplayChange,
  scoreMax = 100,
  onScoreMaxChange,
  onInsertColumn,
  grouped,
  onGroupChange,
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
          {onGroupChange && <button type="button" aria-pressed={Boolean(grouped)} disabled={saving} onClick={() => { onGroupChange(); handleOpenChange(false); }} className="flex h-8 w-full items-center justify-between rounded-lg px-1.5 text-left text-sm hover:bg-[var(--hover-bg)] disabled:opacity-50">
            <span>按此列分组</span>
            {grouped && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>}
          {onInsertColumn && <>
            <button type="button" disabled={saving || field.type === 'primary'} onClick={() => onInsertColumn('left')} className="flex h-8 w-full items-center rounded-lg px-1.5 text-left text-sm hover:bg-[var(--hover-bg)] disabled:cursor-default disabled:opacity-50">在左侧增加列</button>
            <button type="button" disabled={saving} onClick={() => onInsertColumn('right')} className="flex h-8 w-full items-center rounded-lg px-1.5 text-left text-sm hover:bg-[var(--hover-bg)] disabled:cursor-default disabled:opacity-50">在右侧增加列</button>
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
        scoreDisplay={scoreDisplay}
        onScoreDisplayChange={onScoreDisplayChange}
        scoreMax={scoreMax}
        onScoreMaxChange={onScoreMaxChange}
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
