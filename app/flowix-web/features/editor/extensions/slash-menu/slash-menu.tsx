import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { createRoot, type Root } from 'react-dom/client';
import { useNoteStore } from '@features/memo/store/note-store';
import { openNoteMention, invalidateMentionNotes } from '@features/editor/extensions/note-mention';
import {
  SLASH_MENU_ITEMS,
  SlashMenuDropdown,
  getSlashMenuItemLabel,
  type SlashMenuItem,
} from '@features/editor/extensions/slash-menu/slash-menu-dropdown';
import { getCurrentAppLanguage } from '@features/preferences/public/runtime-api';
import { translate } from '@/lib/i18n';
import { applyListType } from '../lists/list-transforms';
import type { TableViewType } from '@features/multidimensional-table/public/create-api';
import { insertTableTemplate } from '../table/table-templates';

/** 插件状态 = 上一次事务刚插入 `/` 之后的位置；null 表示没有。 */
export const slashMenuPluginKey = new PluginKey<number | null>('slashMenu');

interface SlashMenuState {
  triggerFrom: number;
  deleteFrom: number;
  query: string;
  cursorPos: number;
}

interface MenuInstance {
  selectedIndex: number;
  scrollSelectedItem: boolean;
  items: SlashMenuItem[];
  onOpenComponentPicker?: (editor: Editor) => void;
}

let menuState: SlashMenuState | null = null;
let menuRoot: Root | null = null;
let menuContainer: HTMLDivElement | null = null;
let activeEditor: Editor | null = null;
let activeView: EditorView | null = null;
let menuInstance: MenuInstance | null = null;
let menuOpenId = 0;
let menuResizeObserver: ResizeObserver | null = null;
let menuMeasuredHeight = 0;
/** 菜单打开期间正在合成 (IME) 的 view；合成中的事务不能用来判定 query。 */
let composingOwner: { view: EditorView; openId: number } | null = null;
let positionFrame: number | null = null;

function disposeMenuRoot(root: Root, container: HTMLDivElement) {
  window.setTimeout(() => {
    root.unmount();
    container.remove();
  }, 0);
}

const TABLE_VIEW_TYPE_BY_SLASH_ID: Partial<Record<SlashMenuItem['id'], TableViewType>> = {
  'table-reference': 'table',
  'table-kanban-view': 'kanban',
  'table-calendar-view': 'calendar',
  'table-gallery-view': 'gallery',
};

function filterItems(query: string): SlashMenuItem[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (!normalizedQuery) return SLASH_MENU_ITEMS;

  const language = getCurrentAppLanguage();

  return SLASH_MENU_ITEMS.filter((item) => {
    const labelText = getSlashMenuItemLabel(item, language);
    const haystack = [
      item.id,
      labelText,
      item.description,
      item.descriptionKey ? translate(language, item.descriptionKey) : '',
      ...item.keywords,
    ].join(' ').toLowerCase();

    return haystack.includes(normalizedQuery);
  });
}

function closeMenu(ownerView?: EditorView) {
  if (ownerView && activeView !== ownerView) return;

  const decorationView = activeView;
  menuOpenId += 1;
  if (positionFrame !== null) {
    window.cancelAnimationFrame(positionFrame);
    positionFrame = null;
  }
  document.removeEventListener('mousedown', handlePointerDownOutside, true);
  window.removeEventListener('resize', handleWindowResize);
  window.removeEventListener('scroll', handleScrollOutside, true);
  menuResizeObserver?.disconnect();
  menuResizeObserver = null;
  menuMeasuredHeight = 0;

  const root = menuRoot;
  const container = menuContainer;
  menuRoot = null;
  menuContainer = null;

  menuState = null;
  activeEditor = null;
  activeView = null;
  menuInstance = null;
  composingOwner = null;

  if (root && container) {
    disposeMenuRoot(root, container);
  } else {
    container?.remove();
  }

  refreshEditorDecorations(decorationView);
}

/** Force ProseMirror to re-read the view-only query decoration after open/close. */
function refreshEditorDecorations(view: EditorView | null) {
  if (!view || view.isDestroyed) return;

  window.setTimeout(() => {
    if (view.isDestroyed) return;
    view.dispatch(view.state.tr.setMeta('addToHistory', false));
  }, 0);
}

function isCurrentMenuView(view: EditorView, openId = menuOpenId): boolean {
  return (
    openId === menuOpenId &&
    activeView === view &&
    !view.isDestroyed &&
    Boolean(menuRoot && menuContainer && menuState && menuInstance)
  );
}

/**
 * 输入法 (IME) 合成期间 editor 仍会提交事务，但那时 state 里的文本是
 * 半成品 (拼音串、临时占位)，用它判定 query 会把刚打开的菜单立即关掉。
 * 与 mention 菜单 (shared/suggestion-menu.tsx) 同一套判定。
 */
function isComposing(view: EditorView): boolean {
  return (
    (composingOwner?.view === view && composingOwner.openId === menuOpenId)
    || view.composing
  );
}

/** Let host-level navigation defer to this view's active command menu. */
export function isSlashMenuOpen(view: EditorView): boolean {
  return isCurrentMenuView(view);
}

function handlePointerDownOutside(event: MouseEvent) {
  const target = event.target;
  if (target instanceof Node && menuContainer?.contains(target)) return;
  closeMenu();
}

function handleWindowResize() {
  closeMenu();
}

// 滚动关闭 ── 与 mention (suggestion-menu.tsx) 同源: 只在滚动发生在
// menuContainer 外时才关闭。弹窗自身 overflow-y:auto, 用户在弹窗内
// 滚轮 / 触摸滚动时 scroll 事件会冒泡到 window (capture 阶段也会捕到),
// 不过滤就会把刚打开的弹窗立刻关掉。
function handleScrollOutside(event: Event) {
  const target = event.target;
  if (target instanceof Node && menuContainer?.contains(target)) return;
  const view = activeView;
  if (!view || view.isDestroyed) {
    closeMenu();
    return;
  }

  schedulePositionUpdate(view);
}

/** Coalesce menu reflows from typing and scrolling into one frame. */
function schedulePositionUpdate(view: EditorView) {
  if (positionFrame !== null) return;
  const openId = menuOpenId;
  positionFrame = window.requestAnimationFrame(() => {
    positionFrame = null;
    if (!isCurrentMenuView(view, openId)) return;
    try {
      updatePosition(view);
    } catch {
      closeMenu(view);
    }
  });
}

function getSlashTriggerDeleteFrom(view: EditorView, pos: number): number | null {
  const $pos = view.state.doc.resolve(pos);
  if (!$pos.parent.isTextblock) return null;
  if ($pos.parentOffset === 0) return pos;

  const previousChar = view.state.doc.textBetween(pos - 1, pos, '\n', '\n');
  return /\s/.test(previousChar) ? pos - 1 : null;
}

/**
 * 记录「本次事务在光标前刚插入了一个 `/`」，null 表示没有。
 *
 * 为什么需要它: 浏览器并不保证「键入的字符」都经过 handleTextInput。
 * WebKit 的 DOMObserver 回读路径和 IME 合成提交 (insertCompositionText /
 * insertFromComposition) 都会直接改文档，PM 不会再调 handleTextInput，
 * 于是首次输入 `/` 时菜单完全没有反应。这里把「刚插入了 /」记成插件状态，
 * 由 update() 补开菜单，两条路径共用同一套触发位置校验。
 */
function detectInsertedSlash(tr: Transaction): number | null {
  if (!tr.docChanged) return null;
  // 粘贴 / 拖放带 uiEvent 元数据，不属于键入；undo / redo 与规范化事务
  // 标了 addToHistory:false，也不该重新唤起菜单。
  if (tr.getMeta('uiEvent')) return null;
  if (tr.getMeta('addToHistory') === false) return null;

  let insertedAt: number | null = null;
  tr.mapping.maps.forEach((map) => {
    map.forEach((oldStart, oldEnd, newStart, newEnd) => {
      if (insertedAt !== null) return;
      if (oldStart !== oldEnd || newEnd !== newStart + 1) return;
      if (tr.doc.textBetween(newStart, newEnd) !== '/') return;
      insertedAt = newEnd;
    });
  });
  return insertedAt;
}

/** 原生输入路径 (未经过 handleTextInput) 插入 `/` 后补开菜单。 */
function openMenuAfterNativeSlashInput(
  view: EditorView,
  editor: Editor,
  onOpenComponentPicker?: (editor: Editor) => void,
): void {
  const insertedAt = slashMenuPluginKey.getState(view.state);
  if (insertedAt == null) return;

  const { selection } = view.state;
  if (!editor.isEditable || !selection.empty || selection.from !== insertedAt) return;
  if (!selection.$from.parent.isTextblock) return;

  const triggerFrom = insertedAt - 1;
  const deleteFrom = getSlashTriggerDeleteFrom(view, triggerFrom);
  if (deleteFrom === null) return;

  openMenu(view, editor, triggerFrom, deleteFrom, onOpenComponentPicker);
  // Native DOM/IME input opens from PluginView.update, after ProseMirror has
  // already read decorations for this transaction. Schedule one view refresh.
  refreshEditorDecorations(view);
}

function isBlockStartTrigger(editor: Editor): boolean {
  if (!menuState) return false;
  const $trigger = editor.state.doc.resolve(menuState.triggerFrom);
  return $trigger.parent.isTextblock && $trigger.parentOffset === 0;
}

function getSlashBlockRange(editor: Editor): { from: number; to: number } | null {
  if (!menuState) return null;

  const $trigger = editor.state.doc.resolve(menuState.triggerFrom);
  if ($trigger.depth < 1 || !$trigger.parent.isTextblock) return null;

  return {
    from: $trigger.before($trigger.depth),
    to: $trigger.after($trigger.depth),
  };
}

function getEmptyBlockRangeAfterSlashDelete(
  range: { from: number; to: number } | null
): { from: number; to: number } | undefined {
  if (!range) return undefined;
  return { from: range.from, to: range.from + 2 };
}

function prepareSlashBlockTarget(editor: Editor): { from: number; to: number } | undefined {
  if (!menuState) return undefined;
  if (isBlockStartTrigger(editor)) {
    const range = getSlashBlockRange(editor);
    deleteTriggerText(editor);
    return getEmptyBlockRangeAfterSlashDelete(range);
  }

  const { state, view } = editor;
  const paragraphType = state.schema.nodes.paragraph;
  if (!paragraphType) {
    deleteTriggerText(editor);
    return undefined;
  }

  const $trigger = state.doc.resolve(menuState.triggerFrom);
  if ($trigger.depth < 1 || !$trigger.parent.isTextblock) {
    deleteTriggerText(editor);
    return undefined;
  }

  const blockEnd = $trigger.after($trigger.depth);
  const to = state.selection.from;
  let tr = state.tr.delete(menuState.deleteFrom, to);
  const insertPos = tr.mapping.map(blockEnd, -1);
  tr = tr.insert(insertPos, paragraphType.create());
  const selectionPos = insertPos + 1;
  tr = tr.setSelection(TextSelection.create(tr.doc, selectionPos));
  view.dispatch(tr.scrollIntoView());

  return { from: insertPos, to: insertPos + 2 };
}

function insertHorizontalRuleAtRange(
  editor: Editor,
  range: { from: number; to: number } | undefined
): boolean {
  const horizontalRuleType = editor.state.schema.nodes.horizontalRule;
  const paragraphType = editor.state.schema.nodes.paragraph;
  if (!horizontalRuleType || !paragraphType || !range) {
    return editor.chain().focus().setHorizontalRule().run();
  }

  const { state, view } = editor;
  const from = Math.max(0, Math.min(range.from, state.doc.content.size));
  const to = Math.max(from, Math.min(range.to, state.doc.content.size));
  const horizontalRule = horizontalRuleType.create();
  const paragraph = paragraphType.create();
  const tr = state.tr.replaceWith(from, to, [horizontalRule, paragraph]);
  const selectionPos = Math.min(from + horizontalRule.nodeSize + 1, tr.doc.content.size);
  tr.setSelection(TextSelection.create(tr.doc, selectionPos));
  view.dispatch(tr.scrollIntoView());
  return true;
}

function getQuery(view: EditorView, triggerFrom: number): string | null {
  const { selection } = view.state;
  if (!selection.empty || selection.from < triggerFrom + 1) return null;

  const $trigger = view.state.doc.resolve(triggerFrom);
  const $cursor = view.state.doc.resolve(selection.from);
  if ($trigger.sameParent($cursor) === false) return null;

  const query = view.state.doc.textBetween(triggerFrom + 1, selection.from, '\n', '\n');
  if (/[\s/]/.test(query)) return null;

  return query;
}

const SLASH_MENU_MAX_HEIGHT_REM = 20;
const SLASH_MENU_MIN_HEIGHT_REM = 10;
const SLASH_MENU_MAX_HEIGHT_PX = SLASH_MENU_MAX_HEIGHT_REM * 16;
const SLASH_MENU_MIN_HEIGHT_PX = SLASH_MENU_MIN_HEIGHT_REM * 16;

function updatePosition(view: EditorView) {
  if (!menuContainer || !menuState) return;

  // React may commit root.render after this frame's position request. Use the
  // ResizeObserver's committed size instead of reading a stale offsetHeight.
  const measuredHeight = menuMeasuredHeight;
  if (measuredHeight <= 0) return;

  // Keep slash menu positioning consistent with mention menus: horizontal
  // anchor follows the trigger character, vertical placement follows the
  // active cursor line while the query changes.
  const cursorCoords = view.coordsAtPos(view.state.selection.from);
  const slashCoords = view.coordsAtPos(menuState.triggerFrom);
  const menuWidth = 220;
  const viewportPadding = 8;
  const menuGap = 6;

  const heightForFlip = Math.min(
    measuredHeight,
    SLASH_MENU_MAX_HEIGHT_PX,
  );

  const spaceBelow = window.innerHeight - cursorCoords.bottom - viewportPadding;
  const spaceAbove = cursorCoords.top - viewportPadding;

  // Flip above the block when below is too tight and above has more room.
  const placeAbove =
    spaceBelow < heightForFlip + menuGap && spaceAbove > spaceBelow;

  // 视口自适应高度 ── 与 mention (suggestion-menu.tsx#updatePosition)
  // 同源: 可用空间 = 视口 - gap - padding, 但不低于 min-height (视口
  // 极端窄时菜单仍按 min-height 渲染, 内部 overflow-y 兜底滚动)。
  // 高度超过 max-height 时内部滚动, 弹窗本身不超出窗口上下边界。
  const availableHeight = placeAbove
    ? Math.max(SLASH_MENU_MIN_HEIGHT_PX, spaceAbove - menuGap)
    : Math.max(SLASH_MENU_MIN_HEIGHT_PX, spaceBelow - menuGap);
  const maxHeight = Math.min(SLASH_MENU_MAX_HEIGHT_PX, availableHeight);

  const maxHeightValue = `${maxHeight}px`;
  if (menuContainer.style.maxHeight !== maxHeightValue) {
    menuContainer.style.maxHeight = maxHeightValue;
  }
  const renderedHeight = Math.min(measuredHeight, maxHeight);

  const top = placeAbove
    ? Math.max(viewportPadding, cursorCoords.top - renderedHeight - menuGap)
    : Math.min(
        cursorCoords.bottom + menuGap,
        Math.max(viewportPadding, window.innerHeight - renderedHeight - viewportPadding)
      );

  const left = Math.min(
    Math.max(slashCoords.left, viewportPadding),
    Math.max(viewportPadding, window.innerWidth - menuWidth - viewportPadding)
  );

  menuContainer.style.transformOrigin = placeAbove ? 'bottom left' : 'top left';
  menuContainer.style.top = `${top}px`;
  menuContainer.style.left = `${left}px`;
  menuContainer.style.visibility = 'visible';
}

function renderMenu(view: EditorView, reposition = true) {
  if (!isCurrentMenuView(view)) return;
  const openId = menuOpenId;
  const root = menuRoot;
  const instance = menuInstance;
  if (!root || !instance) return;

  root.render(
    <SlashMenuDropdown
      language={getCurrentAppLanguage()}
      items={instance.items}
      selectedIndex={instance.selectedIndex}
      scrollSelectedItem={instance.scrollSelectedItem}
      onHover={(index) => {
        if (!isCurrentMenuView(view, openId)) return;
        if (!menuInstance) return;
        if (menuInstance.selectedIndex === index && !menuInstance.scrollSelectedItem) return;
        menuInstance.selectedIndex = index;
        menuInstance.scrollSelectedItem = false;
        renderMenu(view, false);
      }}
      onSelect={(item) => {
        if (isCurrentMenuView(view, openId)) handleSelect(item);
      }}
    />
  );

  // Coalesce cursor/viewport changes. ResizeObserver handles the committed
  // menu size before paint when filtering changes the popup height.
  if (reposition) schedulePositionUpdate(view);
}

function openMenu(
  view: EditorView,
  editor: Editor,
  triggerFrom: number,
  deleteFrom: number,
  onOpenComponentPicker?: (editor: Editor) => void,
) {
  closeMenu();

  menuState = { triggerFrom, deleteFrom, query: '', cursorPos: view.state.selection.from };
  activeEditor = editor;
  activeView = view;
  menuInstance = {
    selectedIndex: 0,
    scrollSelectedItem: true,
    items: SLASH_MENU_ITEMS,
    onOpenComponentPicker,
  };

  menuContainer = document.createElement('div');
  menuContainer.className = 'flowix-popover-enter';
  menuContainer.style.position = 'fixed';
  menuContainer.style.zIndex = '2147483647';
  menuContainer.style.width = '220px';
  menuContainer.style.maxWidth = 'calc(100vw - 16px)';
  menuContainer.style.visibility = 'hidden';
  document.body.appendChild(menuContainer);
  menuRoot = createRoot(menuContainer);

  const container = menuContainer;
  const openId = menuOpenId;
  menuResizeObserver = new ResizeObserver((entries) => {
    if (!isCurrentMenuView(view, openId) || menuContainer !== container) return;
    const entry = entries.find((candidate) => candidate.target === container);
    if (!entry) return;

    const nextHeight = entry.contentRect.height;
    if (!Number.isFinite(nextHeight) || nextHeight <= 0) return;
    const changed = Math.abs(nextHeight - menuMeasuredHeight) >= 0.5;
    menuMeasuredHeight = nextHeight;

    if (container.style.visibility === 'hidden') {
      // Position the first committed size before revealing the popup.
      schedulePositionUpdate(view);
    } else if (changed) {
      // ResizeObserver runs after layout and before paint. Re-anchor and update
      // the viewport cap now so a filtered menu cannot paint with stale size.
      try {
        updatePosition(view);
      } catch {
        closeMenu(view);
      }
    }
  });
  menuResizeObserver.observe(container);

  document.addEventListener('mousedown', handlePointerDownOutside, true);
  window.addEventListener('resize', handleWindowResize);
  window.addEventListener('scroll', handleScrollOutside, true);

  renderMenu(view);
}

function deleteTriggerText(editor: Editor): boolean {
  if (!menuState) return false;

  const to = editor.state.selection.from;
  editor.chain().focus().deleteRange({
    from: menuState.deleteFrom,
    to,
  }).run();

  return true;
}

function memoTitleFromFilename(filename: string): string {
  const stripped = filename.replace(/\.md$/i, '').trim();
  if (stripped) return stripped;
  // 同步命名兜底走当前语言的 memo.untitled (zh-CN "未命名的笔记" / en-US "Untitled memo")。
  const language = getCurrentAppLanguage();
  return translate(language, 'memo.untitled');
}

async function createChildNoteReference(editor: Editor): Promise<void> {
  const store = useNoteStore.getState();
  const notebook = store.selectedNotebook;
  if (!notebook || !editor.schema.nodes.noteReference) return;

  deleteTriggerText(editor);
  const insertAt = editor.state.selection.from;
  closeMenu();

  try {
    const created = await store.createNote(undefined, notebook.id);
    invalidateMentionNotes(notebook.id);
    editor
      .chain()
      .focus()
      .setTextSelection(Math.min(insertAt, editor.state.doc.content.size))
      .insertContent({
        type: 'noteReference',
        attrs: {
          notebookId: notebook.id,
          notebookName: notebook.name,
          title: memoTitleFromFilename(created.relativePath.split('/').pop() ?? created.relativePath),
          originalPath: created.path,
          relativePath: created.relativePath,
          stale: false,
        },
      })
      .run();
  } catch (err) {
    console.error('[SlashMenu] create child note failed:', err);
  }
}

function getSlashReferencePickerContext(editor: Editor, blockRange: { from: number; to: number } | null) {
  const replaceRange = isBlockStartTrigger(editor)
    ? blockRange ?? undefined
    : prepareSlashBlockTarget(editor);
  const editorColumn = editor.view.dom.closest<HTMLElement>('[data-workspace-host]')
    ?? editor.view.dom.closest<HTMLElement>('.markdown-editor')
    ?? editor.view.dom;
  const anchor = { kind: 'editor-column' as const, element: editorColumn };
  return { anchor, replaceRange };
}

type ReferencePickerTarget = {
  replaceRange: { from: number; to: number };
  anchor: ReturnType<typeof getSlashReferencePickerContext>['anchor'];
};

/**
 * Opens the reference picker for a slash item on demand.
 *
 * The media-library, multidimensional-table, and work-documents pickers each
 * pull a large feature graph. Importing them statically made every editor mount
 * pay for all three, so they are resolved here instead.
 */
async function openReferencePicker(
  itemId: SlashMenuItem['id'],
  editor: Editor,
  target: ReferencePickerTarget,
  preferredViewType: TableViewType | undefined,
): Promise<void> {
  const { replaceRange, anchor } = target;
  if (itemId === 'media-library-reference') {
    const { openMediaLibraryReferencePicker } = await import('@features/media-library/media-library-reference-picker');
    openMediaLibraryReferencePicker(editor, replaceRange, anchor);
    return;
  }
  if (itemId === 'work-documents-list') {
    const { openWorkDocumentsReferencePicker } = await import('@features/work-documents/public/reference-api');
    openWorkDocumentsReferencePicker(editor, replaceRange, anchor);
    return;
  }
  const { openTableReferencePicker } = await import('@features/multidimensional-table/public/reference-picker-api');
  openTableReferencePicker(editor, replaceRange, anchor, preferredViewType);
}

function handleSelect(item: SlashMenuItem): void {
  if (!activeEditor || !menuState) return;

  const editor = activeEditor;
  const slashBlockRange = getSlashBlockRange(editor);

  if (item.id === 'component') {
    const openPicker = menuInstance?.onOpenComponentPicker;
    prepareSlashBlockTarget(editor);
    closeMenu();
    openPicker?.(editor);
    return;
  }

  if (item.id === 'create-child-note') {
    void createChildNoteReference(editor);
    return;
  }

  if (item.id === 'reference-note') {
    deleteTriggerText(editor);
    closeMenu();
    openNoteMention(editor);
    return;
  }

  if (item.id === 'table') {
    if (editor.isDestroyed || !editor.isEditable || editor.isActive('table')) {
      closeMenu();
      return;
    }
    const targetRange = prepareSlashBlockTarget(editor);
    const target = targetRange ? editor.state.doc.nodeAt(targetRange.from) : null;
    // A paragraph-start slash can leave existing text after the cursor.
    const replaceRange = target?.isTextblock && target.content.size === 0 ? targetRange : undefined;
    closeMenu();
    insertTableTemplate(editor, 'default', { language: getCurrentAppLanguage(), replaceRange });
    return;
  }

  const preferredViewType = TABLE_VIEW_TYPE_BY_SLASH_ID[item.id];
  if (item.id === 'media-library-reference' || item.id === 'work-documents-list' || preferredViewType) {
    const { anchor, replaceRange } = getSlashReferencePickerContext(editor, slashBlockRange);
    closeMenu();
    if (!replaceRange) return;
    // Each picker brings its own feature graph (filters, previews, table
    // models). Resolve only the one the user picked, at click time.
    void openReferencePicker(item.id, editor, { replaceRange, anchor }, preferredViewType);
    return;
  }

  if (item.id === 'math-block') {
    prepareSlashBlockTarget(editor);
    closeMenu();
    editor.chain().focus().insertMathBlock().run();
    return;
  }

  if (item.id === 'web-card') {
    prepareSlashBlockTarget(editor);
    closeMenu();
    editor.chain().focus().insertWebCard().run();
    return;
  }

  if (item.id === 'horizontal-rule') {
    const range = prepareSlashBlockTarget(editor);
    closeMenu();
    insertHorizontalRuleAtRange(editor, range);
    return;
  }

  // 块级切换 (标题 / 正文 / 引用 / 列表 / 分割线) ── 与 insertTable 同源: 先 deleteRange
  // 抹掉 "/query" 让光标停在空块首, 再 toggle/set 把当前空段落换成目标块。
  // 这样不会出现 "/引用" 这种残留字符, 也避免选中既有段落内容被误改。
  const blockToggleById: Partial<Record<SlashMenuItem['id'], () => void>> = {
    'heading-1': () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
    'heading-2': () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
    'heading-3': () => editor.chain().focus().toggleHeading({ level: 3 }).run(),
    'heading-4': () => editor.chain().focus().toggleHeading({ level: 4 }).run(),
    'paragraph': () => editor.chain().focus().setParagraph().run(),
    'blockquote': () => editor.chain().focus().toggleBlockquote().run(),
    'code-block': () => editor.chain().focus().toggleCodeBlock().run(),
    'bullet-list': () => { applyListType(editor, 'bulletList'); },
    'ordered-list': () => { applyListType(editor, 'orderedList'); },
    'task-list': () => { applyListType(editor, 'taskList'); },
  };
  const blockToggle = blockToggleById[item.id];
  if (blockToggle) {
    prepareSlashBlockTarget(editor);
    closeMenu();
    blockToggle();
    return;
  }

  const acceptById: Partial<Record<SlashMenuItem['id'], string>> = {
    image: 'image/*',
    video: 'video/*',
  };

  const replaceRange = prepareSlashBlockTarget(editor);
  closeMenu();

  editor.commands.openFileDialog({
    accept: acceptById[item.id],
    multiple: true,
    replaceRange,
  });
}

function refreshMenuFromEditor(view: EditorView, force = false) {
  if (!isCurrentMenuView(view)) return;
  const state = menuState;
  const instance = menuInstance;
  if (!state || !instance) return;
  // 合成中的文档是半成品，等 compositionend 再刷新/判定。
  if (isComposing(view)) return;

  const query = getQuery(view, state.triggerFrom);
  if (query === null) {
    closeMenu(view);
    return;
  }

  if (!force && query === state.query) {
    // The slash character is inserted after openMenu renders. Its first
    // editor update keeps the query empty but moves the cursor anchor.
    if (state.cursorPos !== view.state.selection.from) {
      state.cursorPos = view.state.selection.from;
      schedulePositionUpdate(view);
    }
    return;
  }

  state.query = query;
  state.cursorPos = view.state.selection.from;
  instance.items = filterItems(query);
  instance.selectedIndex = Math.min(
    instance.selectedIndex,
    Math.max(instance.items.length - 1, 0)
  );
  instance.scrollSelectedItem = true;
  renderMenu(view);
}

export const SlashMenu = Extension.create<{ onOpenComponentPicker?: (editor: Editor) => void }>({
  name: 'slashMenu',
  // An open menu owns navigation/confirmation ahead of paragraph, list, and
  // Tab handlers. Gap input normalization (1200) still runs before it.
  priority: 1150,

  addOptions() {
    return { onOpenComponentPicker: undefined };
  },

  addProseMirrorPlugins() {
    const editor = this.editor;
    const onOpenComponentPicker = this.options.onOpenComponentPicker;

    return [
      new Plugin<number | null>({
        key: slashMenuPluginKey,

        /** 上一次事务是否刚插入 `/`（位置 = `/` 之后），供 update 兜底开菜单。 */
        state: {
          init: () => null,
          apply: (tr) => detectInsertedSlash(tr),
        },

        view(view) {
          const handleBlur = (event: FocusEvent) => {
            const nextTarget = event.relatedTarget;
            if (nextTarget instanceof Node && menuContainer?.contains(nextTarget)) return;
            closeMenu(view);
          };
          const handleCompositionStart = () => {
            if (activeView === view && menuState) composingOwner = { view, openId: menuOpenId };
          };
          const handleCompositionEnd = () => {
            const composition = composingOwner;
            if (composition?.view !== view) return;
            composingOwner = null;
            // 合成提交后文档才稳定，等这一轮事务落地再刷新 (否则读到半成品)。
            window.setTimeout(() => {
              if (isCurrentMenuView(view, composition.openId)) refreshMenuFromEditor(view);
            }, 0);
          };
          view.dom.addEventListener('compositionstart', handleCompositionStart);
          view.dom.addEventListener('compositionend', handleCompositionEnd);
          view.dom.addEventListener('blur', handleBlur);

          return {
            update(updatedView) {
              if (updatedView.isDestroyed || updatedView !== view) return;
              if (menuState) refreshMenuFromEditor(updatedView);
              else openMenuAfterNativeSlashInput(updatedView, editor, onOpenComponentPicker);
            },
            destroy() {
              if (!view.isDestroyed) {
                view.dom.removeEventListener('compositionstart', handleCompositionStart);
                view.dom.removeEventListener('compositionend', handleCompositionEnd);
                view.dom.removeEventListener('blur', handleBlur);
              }
              closeMenu(view);
            },
          };
        },

        props: {
          decorations(state) {
            if (!menuState || !activeView || activeView.state !== state) {
              return DecorationSet.empty;
            }

            const { triggerFrom } = menuState;
            const to = state.selection.from;
            const query = getQuery(activeView, triggerFrom);
            if (to <= triggerFrom || query === null) {
              return DecorationSet.empty;
            }

            const isEmptyQuery = query.length === 0;
            return DecorationSet.create(state.doc, [
              Decoration.inline(triggerFrom, to, {
                nodeName: 'span',
                class: `slash-menu-query-active${isEmptyQuery ? ' is-empty' : ''}`,
                ...(isEmptyQuery
                  ? { 'data-placeholder': translate(getCurrentAppLanguage(), 'editor.slash.searchPlaceholder') }
                  : {}),
              }),
            ]);
          },

          handleTextInput(view, from, _to, text) {
            if (text !== '/') return false;

            const deleteFrom = getSlashTriggerDeleteFrom(view, from);
            if (!editor.isEditable || deleteFrom === null) {
              closeMenu(view);
              return false;
            }

            openMenu(view, editor, from, deleteFrom, onOpenComponentPicker);
            return false;
          },

          handleKeyDown(view, event) {
            if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return false;
            if (!isCurrentMenuView(view) || !menuState || !menuInstance) return false;

            if (event.key === 'ArrowUp') {
              event.preventDefault();
              menuInstance.selectedIndex = menuInstance.selectedIndex > 0
                ? menuInstance.selectedIndex - 1
                : Math.max(menuInstance.items.length - 1, 0);
              menuInstance.scrollSelectedItem = true;
              renderMenu(view, false);
              return true;
            }

            if (event.key === 'ArrowDown') {
              event.preventDefault();
              menuInstance.selectedIndex = menuInstance.selectedIndex < menuInstance.items.length - 1
                ? menuInstance.selectedIndex + 1
                : 0;
              menuInstance.scrollSelectedItem = true;
              renderMenu(view, false);
              return true;
            }

            if (event.key === 'Escape') {
              event.preventDefault();
              closeMenu(view);
              return true;
            }

            if (event.key === 'Enter') {
              event.preventDefault();
              const item = menuInstance.items[menuInstance.selectedIndex];
              if (item) handleSelect(item);
              return true;
            }

            if (event.key === 'Tab') {
              event.preventDefault();
              const direction = event.shiftKey ? -1 : 1;
              const count = menuInstance.items.length;
              if (count > 0) {
                menuInstance.selectedIndex = (menuInstance.selectedIndex + direction + count) % count;
                menuInstance.scrollSelectedItem = true;
                renderMenu(view, false);
              }
              return true;
            }

            return false;
          },
        },
      }),
    ];
  },
});
