import type { Editor } from '@tiptap/core';
import { useTableEditorState } from './use-table-editor-state';
import { CaretDownIcon, CheckIcon, TextAUnderlineIcon } from '@phosphor-icons/react';
import { Fragment, useCallback, useState, type ReactNode } from 'react';
import { useI18n } from '@/lib/i18n';
import type { I18nKey } from '@/lib/i18n/locales';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@shared/ui/dropdown-menu';
import { POPUP_SEPARATOR_CLASS } from '@shared/ui/popup-separator';
import { PopupScrollArea } from '@shared/ui/popup-scroll-area';
import { Tooltip } from '@shared/ui/tooltip';
import { TABLE_STYLE_ROW_ROLES, type TableBorderStyle, type TableColumnRole, type TableRowRole, type TableStyleId } from './table-presentation';
import { getBorderExtendsHint, getTablePresentationSelection, setTableCellBorder, setTableColumnRole, setTableRowRole, setTableStyle } from './table-style-commands';
import { TABLE_TEMPLATE_OPTIONS } from './table-templates';
import { flowixHighlightBackground, isFlowixTextColor } from '../shared/flowix-text-colors';
import { FlowixBackgroundPalette } from '../../components/flowix-background-palette';
import { setTableBackground } from './table-background-commands';
import { TableBorderIcon, TableBordersIcon, TableDeleteColumnIcon, TableDeleteRowIcon, TableInsertColumnIcon, TableInsertRowIcon, TableOperationsIcon, TableStyleIcon } from './table-style-icon';

interface TableMenuOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  separatorBefore?: boolean;
}

const TABLE_MENU_OPTION_CLASS = 'h-7 gap-3 rounded-lg px-2 py-0 text-left text-sm leading-5 text-[var(--editor-ui-foreground)] hover:bg-[var(--editor-hover-background)] focus-visible:bg-[var(--editor-hover-background)]';
const TABLE_MENU_ACTIVE_CLASS = ' is-active bg-[var(--editor-hover-background)] text-[var(--editor-ui-foreground)]';

type Translate = ReturnType<typeof useI18n>['t'];

/**
 * Value lists are pairs, not objects: the label key is typed as `I18nKey`, so a
 * renamed message fails the build instead of rendering the key.
 */
function optionEntries<T extends string>(
  t: Translate,
  entries: ReadonlyArray<readonly [T, I18nKey]>,
): TableMenuOption<T>[] {
  return entries.map(([value, labelKey]) => ({ value, label: t(labelKey) }));
}

/**
 * One dropdown shell for every table menu.
 *
 * The trigger shows `triggerText` when it has a stable label (a menu name) and
 * hides it when the button must collapse to an icon, but the accessible name is
 * always `label` plus the current value, so screen readers and tests can both
 * find it by value. Icon-only triggers also drop the caret: a 16px glyph next
 * to another 10px glyph reads as clutter, and only the labelled theme button
 * needs an "expandable" hint.
 *
 * The trigger uses the product `Tooltip`, not a native `title`: a native title
 * would stack a second, delayed hint on top and would expose the current value
 * instead of the product wording. `aria-label` keeps `label` + current value.
 *
 * `palette` swaps the scrollable list frame for the selection bubble's highlight
 * panel frame: both colour pickers then share one border / radius / shadow /
 * swatch geometry instead of drifting apart.
 */
function TableMenuShell({
  label, statusLabel, triggerText, icon, open, onOpenChange,
  widthClass = 'min-w-[190px]', scrollerClass = 'max-h-[min(360px,55vh)]', heading,
  palette = false, tooltip, children,
}: {
  label: string;
  statusLabel?: string;
  triggerText?: ReactNode;
  icon: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Override only when a menu needs a different frame than the default one. */
  widthClass?: string;
  scrollerClass?: string;
  heading?: ReactNode;
  /** Colour-picker menus: reuse `.editor-highlight-palette` instead of a menu frame. */
  palette?: boolean;
  /** Product wording for the trigger's hover tooltip. */
  tooltip?: ReactNode;
  children: ReactNode;
}) {
  const title = statusLabel ? `${label}: ${statusLabel}` : label;
  const hasTriggerText = triggerText !== null && triggerText !== undefined;
  const triggerButton = (
    <button type="button" className={`toolbar-button flex h-7 items-center justify-center whitespace-nowrap${open ? ' active' : ''}`}
      aria-label={title} aria-haspopup="true" aria-expanded={open}
      onMouseDown={event => event.preventDefault()}>
      {icon}
      {hasTriggerText ? <span>{triggerText}</span> : null}
      {hasTriggerText && <CaretDownIcon size={10} weight="bold" className="opacity-50" />}
    </button>
  );
  return (
    <DropdownMenu className="table-style-menu-trigger" open={open} onOpenChange={onOpenChange}>
      {tooltip
        // Tooltip needs a real DOM wrapper when the child also merges refs and
        // handlers; same arrangement as the selection bubble's highlight trigger.
        ? <Tooltip content={tooltip}>
          <span className="inline-flex">
            <DropdownMenuTrigger asChild>{triggerButton}</DropdownMenuTrigger>
          </span>
        </Tooltip>
        : <DropdownMenuTrigger asChild>{triggerButton}</DropdownMenuTrigger>}
      <DropdownMenuContent scrollable={false} side="bottom" sideOffset={palette ? 4 : 5} align="start"
        className={palette
          ? 'table-style-menu table-style-menu--palette'
          : `table-style-menu ${widthClass} rounded-xl border-[var(--editor-popup-border)] p-1 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]`}>
        {heading}
        {palette
          ? <div className="editor-highlight-palette">{children}</div>
          : <PopupScrollArea className="table-style-menu-scroll-frame"
            scrollerClassName={`table-style-menu-scroller ${scrollerClass}`}>{children}</PopupScrollArea>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function TableOptionList<T extends string>({
  options, value, onSelect, withSeparators = false,
}: {
  options: TableMenuOption<T>[];
  value: string;
  onSelect: (value: T) => void;
  /** Template groups render a rule between menu groups; single-purpose menus do not. */
  withSeparators?: boolean;
}) {
  return (
    <>
      {options.map(option => (
        <Fragment key={option.value}>
          {withSeparators && option.separatorBefore && <div role="separator" className={POPUP_SEPARATOR_CLASS} />}
          <DropdownMenuItem
            className={`${TABLE_MENU_OPTION_CLASS}${value === option.value ? TABLE_MENU_ACTIVE_CLASS : ''}`}
            onClick={() => onSelect(option.value)}>
            {option.icon}
            <span className="flex-1">{option.label}</span>
            <CheckIcon size={14} weight="bold" aria-hidden="true" className={value === option.value ? '' : 'invisible'} />
          </DropdownMenuItem>
        </Fragment>
      ))}
    </>
  );
}

/**
 * One section frame for every menu: optional rule, heading, children.
 *
 * Both the value pickers and the command list need exactly this — the command
 * list has no current value, so it cannot go through `TableMenuSection`.
 */
function TableMenuGroup({ label, separatorBefore = false, footer, children }: {
  label: string;
  separatorBefore?: boolean;
  /** Rendered outside the stacked list so `space-y` cannot space it. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="table-style-menu-section">
      {separatorBefore && <div className={POPUP_SEPARATOR_CLASS} aria-hidden="true" />}
      <div className="table-style-menu-heading slash-menu-header">
        <span>{label}</span>
      </div>
      <div className="space-y-0.5">{children}</div>
      {footer}
    </section>
  );
}

function TableMenuSection<T extends string>({
  label, value, options, hint, separatorBefore, onSelect,
}: {
  label: string;
  value: string;
  options: TableMenuOption<T>[];
  hint?: ReactNode;
  separatorBefore?: boolean;
  onSelect: (value: T) => void;
}) {
  return (
    <TableMenuGroup label={label} footer={hint} separatorBefore={separatorBefore}>
      <TableOptionList options={options} value={value} onSelect={onSelect} />
    </TableMenuGroup>
  );
}

const HINT_CLASS = 'max-w-[230px] px-2 py-1.5 text-[11px] leading-relaxed text-[var(--editor-muted-foreground)]';

/**
 * Merged-edge notice. It mounts with the border menu, so the connected-span walk
 * (superlinear in the selected cell count) never runs while the user types.
 */
function BorderExtendsHint({ editor, edge }: { editor: Editor; edge: 'top' | 'bottom' }) {
  const { t } = useI18n();
  const selectHint = useCallback((current: Editor) => getBorderExtendsHint(current, edge), [edge]);
  const extendsSelection = useTableEditorState(editor, selectHint);
  return extendsSelection ? <p className={HINT_CLASS}>{t('editor.table.borderMergedHint')}</p> : null;
}

export function TableColumnAlignmentOptions({ editor, value }: { editor: Editor; value: string }) {
  const { t } = useI18n();
  const columns = optionEntries<TableColumnRole>(t, [
    ['label', 'editor.table.columnAlignLeft'],
    ['note', 'editor.table.columnAlignCenter'],
    ['right', 'editor.table.columnAlignRight'],
    ['amount', 'editor.table.columnAmount'],
  ]);
  return <TableOptionList options={columns} value={value === 'default' ? 'label' : value}
    onSelect={role => setTableColumnRole(editor, role)} />;
}

export function TableBorderMenuSections({ editor, selected }: {
  editor: Editor;
  selected: NonNullable<ReturnType<typeof getTablePresentationSelection>>;
}) {
  const { t } = useI18n();
  const borders = optionEntries<TableBorderStyle>(t, [
    ['single', 'editor.table.borderSingle'],
    ['double', 'editor.table.borderDouble'],
    ['none', 'editor.table.borderNone'],
    ['auto', 'editor.table.borderAuto'],
  ]);
  return <>
    <TableMenuSection label={t('editor.table.borderTop')} value={selected.borderTop}
      options={borders.map(option => ({ ...option, icon: <TableBorderIcon edge="top" style={option.value} /> }))}
      hint={<BorderExtendsHint editor={editor} edge="top" />}
      onSelect={value => setTableCellBorder(editor, 'top', value)} />
    <TableMenuSection label={t('editor.table.borderBottom')} value={selected.borderBottom}
      options={borders.map(option => ({ ...option, icon: <TableBorderIcon edge="bottom" style={option.value} /> }))}
      hint={<BorderExtendsHint editor={editor} edge="bottom" />}
      separatorBefore
      onSelect={value => setTableCellBorder(editor, 'bottom', value)} />
  </>;
}

export function TableSwitchIndicator({ checked }: { checked: boolean }) {
  return (
    <span aria-hidden="true" className={`relative h-4 w-7 shrink-0 rounded-full transition-colors ${checked ? 'bg-[var(--editor-primary)]' : 'bg-[var(--editor-muted-background)]'}`}>
      <span className={`absolute left-0.5 top-0.5 h-3 w-3 rounded-full bg-[var(--editor-card-background)] shadow-sm transition-transform ${checked ? 'translate-x-3' : 'translate-x-0'}`} />
    </span>
  );
}

export function TableHeaderToggle({ label, checked, disabled, disabledReason, onToggle }: {
  label: string;
  checked: boolean;
  disabled: boolean;
  disabledReason?: string;
  onToggle: () => void;
}) {
  return (
    <button type="button" role="switch" aria-label={label} aria-checked={checked} disabled={disabled}
      title={disabledReason} aria-description={disabledReason}
      className={`${TABLE_MENU_OPTION_CLASS} flex w-full items-center justify-between disabled:cursor-not-allowed disabled:opacity-50`}
      onMouseDown={event => event.preventDefault()} onClick={onToggle}>
      <span>{label}</span>
      <TableSwitchIndicator checked={checked} />
    </button>
  );
}

export function TableStyleControls({ editor }: { editor: Editor }) {
  const { t, language } = useI18n();
  const [openMenu, setOpenMenu] = useState<'theme' | 'border' | 'font' | 'color' | 'operations' | null>(null);
  const selected = useTableEditorState(editor, getTablePresentationSelection);
  if (!selected) return null;

  const backgroundColor = isFlowixTextColor(selected.rowBackground) ? selected.rowBackground
    : isFlowixTextColor(selected.columnBackground) ? selected.columnBackground : null;

  const styles: TableMenuOption<TableStyleId>[] = TABLE_TEMPLATE_OPTIONS.map(({ styleId, labelKey, menuGroup }, index) => ({
    value: styleId, label: t(labelKey),
    separatorBefore: index > 0 && menuGroup !== TABLE_TEMPLATE_OPTIONS[index - 1].menuGroup,
  }));
  const rows = optionEntries<TableRowRole>(t, [
    ['body', 'editor.table.rowBody'],
    ['group', 'editor.table.rowGroup'],
    ['subtotal', 'editor.table.rowSubtotal'],
    ['total', 'editor.table.rowTotal'],
  ]).filter(option => TABLE_STYLE_ROW_ROLES[selected.style].includes(option.value));
  const borders = optionEntries<TableBorderStyle>(t, [
    ['single', 'editor.table.borderSingle'],
    ['double', 'editor.table.borderDouble'],
    ['none', 'editor.table.borderNone'],
    ['auto', 'editor.table.borderAuto'],
  ]);
  const borderLabel = (value: string) => borders.find(option => option.value === value)?.label ?? t('editor.table.mixed');
  const borderStatus = selected.borderTop === selected.borderBottom
    ? borderLabel(selected.borderTop)
    : t('editor.table.mixed');
  const fontStatus = (rows.length > 0 && selected.row === 'mixed') || selected.column === 'mixed' ? t('editor.table.mixed') : undefined;
  const currentStyleLabel = styles.find(option => option.value === selected.style)?.label ?? t('editor.table.mixed');
  const operationGroups: Array<{
    label: string;
    operations: Array<{ label: string; icon: ReactNode; can: () => boolean; run: () => void }>;
  }> = [
    { label: t('editor.table.rowOperations'), operations: [
      { label: t('editor.table.insertRowBefore'), icon: <TableInsertRowIcon placement="above" />,
        can: () => editor.can().addRowBefore(), run: () => editor.chain().focus(null, { scrollIntoView: false }).addRowBefore().run() },
      { label: t('editor.table.insertRowAfter'), icon: <TableInsertRowIcon placement="below" />,
        can: () => editor.can().addRowAfter(), run: () => editor.chain().focus(null, { scrollIntoView: false }).addRowAfter().run() },
      { label: t('editor.table.deleteRow'), icon: <TableDeleteRowIcon />,
        can: () => editor.can().deleteRow(), run: () => editor.chain().focus(null, { scrollIntoView: false }).deleteRow().run() },
    ] },
    { label: t('editor.table.columnOperations'), operations: [
      { label: t('editor.table.insertColumnBefore'), icon: <TableInsertColumnIcon placement="left" />,
        can: () => editor.can().addColumnBefore(), run: () => editor.chain().focus(null, { scrollIntoView: false }).addColumnBefore().run() },
      { label: t('editor.table.insertColumnAfter'), icon: <TableInsertColumnIcon placement="right" />,
        can: () => editor.can().addColumnAfter(), run: () => editor.chain().focus(null, { scrollIntoView: false }).addColumnAfter().run() },
      { label: t('editor.table.deleteColumn'), icon: <TableDeleteColumnIcon />,
        can: () => editor.can().deleteColumn(), run: () => editor.chain().focus(null, { scrollIntoView: false }).deleteColumn().run() },
    ] },
  ];

  return (
    <div className="editor-toolbar table-style-controls" role="toolbar" aria-label={t('editor.table.theme')}>
      <TableMenuShell label={t('editor.table.theme')} statusLabel={currentStyleLabel}
        triggerText={selected.style === 'default' ? t('editor.table.theme') : currentStyleLabel}
        icon={<TableStyleIcon styleId={selected.style} />}
        tooltip={t('editor.table.theme')}
        open={openMenu === 'theme'} onOpenChange={open => setOpenMenu(open ? 'theme' : null)}
        widthClass="min-w-[172px]" scrollerClass="max-h-[min(320px,55vh)] space-y-0.5"
        heading={(
          <div className="table-style-menu-heading slash-menu-header">
            <span>{t('editor.table.theme')}</span>
          </div>
        )}>
        <TableOptionList options={styles.map(option => ({ ...option, icon: <TableStyleIcon styleId={option.value} /> }))}
          value={selected.style} withSeparators onSelect={value => setTableStyle(editor, value, language)} />
      </TableMenuShell>
      <span className="toolbar-divider table-toolbar-divider" aria-hidden="true" />
      <TableMenuShell label={t('editor.table.borders')} statusLabel={borderStatus}
        triggerText={null} icon={<TableBordersIcon />}
        tooltip={t('editor.table.borderStyle')}
        open={openMenu === 'border'} onOpenChange={open => setOpenMenu(open ? 'border' : null)}>
        <TableBorderMenuSections editor={editor} selected={selected} />
      </TableMenuShell>
      <TableMenuShell label={t('editor.table.font')} statusLabel={fontStatus} triggerText={null}
        icon={<TextAUnderlineIcon size={16} weight="bold" />}
        tooltip={t('editor.table.rowColumnStyle')}
        open={openMenu === 'font'} onOpenChange={open => setOpenMenu(open ? 'font' : null)}>
        <div className="space-y-0.5">
          <TableHeaderToggle label={t('editor.table.headerColumn')} checked={selected.columnHeader}
            disabled={!selected.canToggleHeaderColumn}
            onToggle={() => editor.chain().focus(null, { scrollIntoView: false }).toggleHeaderColumn().run()} />
          <TableHeaderToggle label={t('editor.table.headerRow')} checked={selected.rowHeader}
            disabled={!selected.canToggleHeaderRow}
            disabledReason={selected.headerRowLocked ? t('editor.table.headerRowRequired') : undefined}
            onToggle={() => editor.chain().focus(null, { scrollIntoView: false }).toggleHeaderRow().run()} />
        </div>
        <div className={POPUP_SEPARATOR_CLASS} aria-hidden="true" />
        {rows.length > 0 && <TableMenuSection label={t('editor.table.rowStyle')} value={selected.row}
          options={rows} onSelect={value => setTableRowRole(editor, value)} />}
        <TableMenuGroup label={t('editor.table.columnStyle')} separatorBefore={rows.length > 0}>
          <TableColumnAlignmentOptions editor={editor} value={selected.column} />
        </TableMenuGroup>
      </TableMenuShell>
      <TableMenuShell label={t('editor.table.color')} triggerText={null} palette
        icon={<span aria-hidden="true" className="h-4 w-4 shrink-0 rounded-[4px] border border-[var(--editor-border)]"
          style={{ backgroundColor: backgroundColor ? flowixHighlightBackground(backgroundColor) : 'var(--editor-surface)' }} />}
        tooltip={t('editor.table.rowColumnBackground')}
        open={openMenu === 'color'} onOpenChange={open => setOpenMenu(open ? 'color' : null)}>
        {/* 与选区气泡的高亮面板同款: 两组标题直接分隔, 不再插分隔线。 */}
        <TableMenuGroup label={t('editor.table.rowBackground')}>
          <FlowixBackgroundPalette showLabel={false} value={selected.rowBackground} onChange={color => setTableBackground(editor, 'row', color)} />
        </TableMenuGroup>
        <TableMenuGroup label={t('editor.table.columnBackground')}>
          <FlowixBackgroundPalette showLabel={false} value={selected.columnBackground} onChange={color => setTableBackground(editor, 'column', color)} />
        </TableMenuGroup>
      </TableMenuShell>
      <TableMenuShell label={t('editor.table.rowColumnOperations')} triggerText={null}
        icon={<TableOperationsIcon />}
        tooltip={t('editor.table.rowColumnOperations')}
        open={openMenu === 'operations'} onOpenChange={open => setOpenMenu(open ? 'operations' : null)}>
        {operationGroups.map((group, index) => (
          <TableMenuGroup key={group.label} label={group.label} separatorBefore={index > 0}>
            {group.operations.map(operation => (
              <DropdownMenuItem key={operation.label} className={TABLE_MENU_OPTION_CLASS}
                disabled={!editor.isEditable || !operation.can()}
                onClick={() => operation.run()}>
                {operation.icon}
                <span>{operation.label}</span>
              </DropdownMenuItem>
            ))}
          </TableMenuGroup>
        ))}
      </TableMenuShell>
    </div>
  );
}
