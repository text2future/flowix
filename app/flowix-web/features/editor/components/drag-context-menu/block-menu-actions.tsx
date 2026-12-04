import { useMemo, type ReactNode } from 'react'
import { CheckIcon, TrashSimpleIcon } from '@phosphor-icons/react'
import type { Editor } from '@tiptap/core'
import {
  headingMenuItems,
  listMenuItems,
  blockMenuItems,
  imageMenuItems,
  type BlockMenuItem,
} from '@features/editor/components/drag-context-menu/items'
import type { ImageAlignment } from '@features/editor/components/drag-context-menu/items'
import { useI18n } from '@/lib/i18n'
import { getTablePresentationSelection, duplicateTable, setTableStyle } from '@features/editor/extensions/table/table-style-commands'
import { TABLE_TEMPLATE_OPTIONS } from '@features/editor/extensions/table/table-templates'
import { TableStyleIcon } from '@features/editor/extensions/table/table-style-icon'

export type BlockMenuActionGroup = 'heading' | 'list' | 'block' | 'image' | 'table' | 'mode' | 'danger'

export interface BlockMenuAction {
  id: string
  group: BlockMenuActionGroup
  icon: ReactNode
  label: string
  trailingIcon?: ReactNode
  checked?: boolean
  switch?: boolean
  shortcut?: string
  /** Renders the row inert: skipped by keyboard navigation and not activatable. */
  disabled?: boolean
  /** Tooltip explaining why the row is disabled. */
  disabledReason?: string
  onSelect: () => void
  /**
   * Nested actions revealed on hover / ArrowRight.
   *
   * A parent row may still carry its own `onSelect`: the menu treats the row as
   * a disclosure *and* an action, so activating it runs `onSelect` while the
   * hover/ArrowRight affordance opens the panel. Leave `onSelect` a no-op only
   * when the parent is a pure heading.
   */
  children?: BlockMenuAction[]
  /** Optional non-interactive heading rendered above `children`. */
  childrenGroupLabel?: string
}

export function useBlockMenuActions(
  onMenuItem: (item: BlockMenuItem) => void,
  onDelete: () => void,
  blockTypeName?: string,
  onImageAlign?: (alignment: ImageAlignment) => void,
  editor?: Editor,
  onTableAction?: (action: () => void, keepOpen?: boolean) => void,
  tableSelection?: ReturnType<typeof getTablePresentationSelection>,
): BlockMenuAction[] {
  const { t, language } = useI18n()
  return useMemo(() => {
    if (blockTypeName === 'image' || blockTypeName === 'videoAttachment') {
      return [
        ...imageMenuItems.map((item): BlockMenuAction => ({
          id: `image-align-${item.alignment}`,
          group: 'image',
          icon: item.icon,
          label: t(item.displayKey),
          onSelect: () => onImageAlign?.(item.alignment),
        })),
        {
          id: 'delete',
          group: 'danger',
          icon: <TrashSimpleIcon size={16} weight="bold" />,
          label: t('editor.block.delete'),
          onSelect: onDelete,
        },
      ]
    }

    if (blockTypeName === 'table') {
      const selected = tableSelection
      return [
        {
          id: 'theme', group: 'table',
          icon: null,
          label: t('editor.table.theme'),
          onSelect: () => {},
          children: TABLE_TEMPLATE_OPTIONS.map(({ styleId, labelKey, menuGroup }) => ({
            id: `theme-${styleId}`, group: menuGroup as BlockMenuActionGroup,
            icon: <TableStyleIcon styleId={styleId} />,
            label: t(labelKey), checked: selected?.style === styleId,
            trailingIcon: <CheckIcon size={16} weight="bold" />,
            onSelect: () => onTableAction?.(() => { if (editor) setTableStyle(editor, styleId, language) }),
          })),
        },
        {
          id: 'header-row', group: 'table', icon: null, switch: true,
          label: t('editor.table.headerRow'), checked: selected?.rowHeader ?? false,
          disabled: !selected?.canToggleHeaderRow,
          disabledReason: selected?.headerRowLocked ? t('editor.table.headerRowRequired') : undefined,
          // keepOpen 开关刻意不链 focus: tiptap 的 focus 会在 rAF 里把焦点抢回
          // 编辑器, 之后下一次点击菜单项就会让编辑器 blur 并把弹窗关掉。
          onSelect: () => onTableAction?.(() => { editor?.chain().toggleHeaderRow().run() }, true),
        },
        {
          id: 'header-column', group: 'table', icon: null, switch: true,
          label: t('editor.table.headerColumn'), checked: selected?.columnHeader ?? false,
          disabled: !selected?.canToggleHeaderColumn,
          onSelect: () => onTableAction?.(() => { editor?.chain().toggleHeaderColumn().run() }, true),
        },
        {
          id: 'duplicate', group: 'table', icon: null,
          label: t('editor.table.duplicate'),
          disabled: !editor?.isEditable,
          onSelect: () => onTableAction?.(() => { if (editor) duplicateTable(editor) }),
        },
        {
          id: 'delete',
          group: 'danger',
          icon: null,
          label: t('editor.block.delete'),
          onSelect: onDelete,
        },
      ]
    }

    const actions: BlockMenuAction[] = [
      ...headingMenuItems.map((item): BlockMenuAction => ({
        id: item.kind === 'heading' ? `h${item.level}` : 'paragraph',
        group: 'heading',
        icon: item.icon,
        label: item.kind === 'paragraph' ? t('editor.block.paragraph') : item.display,
        shortcut: item.shortcut,
        onSelect: () => onMenuItem(item),
      })),
      ...listMenuItems.map((item): BlockMenuAction => ({
        id: item.listType,
        group: 'list',
        icon: item.icon,
        label: t(
          item.listType === 'bulletList'
            ? 'editor.block.bulletList'
            : item.listType === 'orderedList'
              ? 'editor.block.orderedList'
              : 'editor.block.taskList',
        ),
        shortcut: item.shortcut,
        onSelect: () => onMenuItem(item),
      })),
      ...blockMenuItems.map((item): BlockMenuAction => ({
        id: item.blockType,
        group: 'block',
        icon: item.icon,
        label: t(item.displayKey),
        onSelect: () => onMenuItem(item),
      })),
      {
        id: 'delete',
        group: 'danger',
        icon: <TrashSimpleIcon size={16} weight="bold" />,
        label: t('editor.block.delete'),
        onSelect: onDelete,
      },
    ]

    return actions
  }, [blockTypeName, onMenuItem, onDelete, onImageAlign, editor, onTableAction, tableSelection, t, language])
}
