import { defineAction } from '@/lib/shortcuts/registry';
import { invokeHandler } from '@/lib/shortcuts/handler-registry';
import { windows } from '@platform/tauri/client';
import { useSettingsStore } from '@/lib/store/settings-store';
import { getThemePreference, setThemePreference } from '@features/preferences/public/runtime-api';
import { navigateBrowserColumnHistory } from '@features/workspace/public/browser-column-api';
import { useWorkspaceFocusStore } from '@features/workspace/store/workspace-focus-store';
import { navigateDocumentHistory } from '@features/document/public/document-navigation-api';
import { isMemberTheme, resolveSystemTheme, type ResolvedThemeId, type ThemeId } from '@/lib/theme';
import { requestFileMenuCommand, type FileMenuCommandKind } from './file-menu-command';
import { requestAppUpdateCheck } from './app-update-command';

/**
 * 集中声明所有 action 的地方。
 *
 * 设计原则:
 *  - `run` 应该是纯事件分发 (dispatch CustomEvent / 调 handler-registry),
 *    不持有 React state, 这样 actions.ts 不依赖 React 上下文, 便于单测。
 *  - 实例相关的逻辑 (哪个编辑器、哪个弹窗) 通过 handler-registry 间接引用,
 *    组件 mount 时 push, unmount 时 pop。
 *  - 业务方应当 *优先* 在这里集中声明, 避免散落在各组件的 useEffect 注册
 *    (那样无法静态追溯 action 列表, 命令面板也读不到)。
 *
 * `group` 字段是稳定的英文 id (与 i18n key 后缀一致), 供排序 / 查找使用;
 * 人类可读的展示文案走 `preferences.shortcuts.group.*` i18n key (见
 * shortcut-i18n.ts 的 GROUP_KEY_BY_ID)。
 *
 * 当前 action 清单 (按 group 排序):
 *
 *   editor
 *     editor.selectAll         ⌘A          editor  — 全选当前编辑器
 *     editor.find              ⌘F          window  — 打开 / 关闭编辑器搜索替换面板
 *     editor.undo              ⌘Z          editor  — 撤销
 *     editor.redo              ⌘⇧Z         editor  — 重做
 *     editor.setHeading1       ⌘1          editor  — 块元素 → H1
 *     editor.setHeading2       ⌘2          editor  — 块元素 → H2
 *     editor.setHeading3       ⌘3          editor  — 块元素 → H3
 *     editor.setHeading4       ⌘4          editor  — 块元素 → H4
 *     editor.setParagraph      ⌘0          editor  — 块元素 → 正文
 *     editor.toggleBulletList   ⌘⌥8         editor  — 块元素 → 无序列表
 *     editor.toggleOrderedList  ⌘⌥7         editor  — 块元素 → 有序列表
 *     editor.toggleTaskList     ⌘⌥9         editor  — 块元素 → 待办列表
 *     editor.toggleBold          ⌘B          editor  — 行内 → 加粗
 *     editor.toggleItalic        ⌘I          editor  — 行内 → 斜体
 *     editor.toggleUnderline     ⌘U          editor  — 行内 → 下划线
 *     editor.toggleBlockquote    ⌘⇧B         editor  — 块元素 → 引用
 *     editor.toggleCodeBlock     ⌘⌥C         editor  — 块元素 → 代码块
 *     editor.insertTable         (无默认键)   editor  — 插入表格
 *     editor.insertImage         (无默认键)   editor  — 插入图片 (选择文件)
 *
 *   navigation
 *     palette.search  ⌘K          no-input — 打开/关闭命令面板 (toggle)
 *     menu.open       ⌘, / Ctrl+, window — 打开偏好设置窗口
 *     history.back    ⌘[ (mac) / Alt+←   window — 后退
 *     history.forward ⌘] (mac) / Alt+→   window — 前进
 *
 *   memo
 *     memo.create            ⌘N          no-input — 新建 Memo
 *     notebook.create        ⌘⌥N         no-input — 新建笔记本
 *     notebook.switcher.toggle ⌘⇧N       no-input — 打开/关闭笔记本下拉面板 (toggle)
 *     file.import.files      (无默认键)   window   — 导入文件到当前笔记本
 *     file.import.folder     (无默认键)   window   — 导入文件夹到当前笔记本
 *
 *   view
 *     theme.toggle         ⌘⌥T         window   — 循环切换主题 (编辑器内也生效)
 *     panel.memoList.toggle ⌘L / Ctrl+L window — 显示/隐藏 memo 列表 (左栏)
 *     panel.properties.toggle (无默认键) window — 显示/隐藏文档属性面板
 *
 *   system
 *     dialog.cancel   Esc         dialog   — 关闭弹窗
 *     dialog.confirm  Enter       dialog   — 确认弹窗
 *     app.update.check (无默认键)  window   — 手动检查更新 (应用菜单)
 *     menu.shortcuts  (无默认键)   window   — 打开偏好设置的「键盘快捷键」页
 *     file.export.markdown / word / pdf (无默认键) window — 导出当前文档
 *     file.print      ⌘P          window   — 打印当前文档
 *     file.share      (无默认键)   window   — 用系统共享面板发送当前文档
 *
 * 文件菜单的这组动作都只 dispatch 命令通道 (`./file-menu-command`), 实现留在
 * 拥有上下文的 feature 里 — 否则导出 / 打印 / 文件树的依赖会被拖进首屏。
 */

// ── 模块常量 ──────────────────────────────────────────────

/** theme.toggle 的循环顺序 — 与 lib/theme/options.ts 的 THEME_OPTIONS 同序。 */
const THEME_CYCLE: readonly ThemeId[] = ['system', 'whale-blue', 'dark', 'mist', 'light', 'everforest', 'ayu-mirage', 'rose-pine-dawn', 'ember', 'ulysses', 'tokyo'];

function resolveThemeId(theme: ThemeId, prefersDark: boolean): ResolvedThemeId {
  return theme === 'system' ? resolveSystemTheme(prefersDark) : theme;
}

function nextVisibleTheme(current: ThemeId, prefersDark: boolean, skipMemberThemes = false): ThemeId {
  const currentResolved = resolveThemeId(current, prefersDark);
  const startIndex = THEME_CYCLE.indexOf(current);
  const start = startIndex < 0 ? 0 : startIndex;

  for (let offset = 1; offset <= THEME_CYCLE.length; offset += 1) {
    const candidate = THEME_CYCLE[(start + offset) % THEME_CYCLE.length];
    if (skipMemberThemes && isMemberTheme(candidate)) continue;
    if (resolveThemeId(candidate, prefersDark) !== currentResolved) {
      return candidate;
    }
  }

  return current;
}

// ── 编辑 ─────────────────────────────────────────────────

defineAction({
  id: 'editor.selectAll',
  titleKey: 'preferences.shortcuts.action.editor.selectAll.title',
  descriptionKey: 'preferences.shortcuts.action.editor.selectAll.description',
  group: 'editor',
  scope: 'editor',
  defaultBinding: {
    mac: 'Mod+A',
    windows: 'Mod+A',
    linux: 'Mod+A',
  },
  alternateBindings: {
    mac: ['Ctrl+A'],
  },
  // Tauri WebView 可能隐藏或错误报告 navigator.platform；全选明确兼容两者，
  // 但不放宽其它 Mod 快捷键的系统语义。
  acceptEitherMod: true,
  run: () => invokeHandler('editor.selectAll'),
});

/**
 * Tiptap 编辑器 — 打开搜索替换面板。
 *
 * scope: 'window' — 与原 markdown-editor.tsx:307-313 行为一致, 任何地方
 * 按 ⌘F 都能打开面板 (无编辑器挂载时, run 返回 false, 落到浏览器默认)。
 *
 * handler 由 MarkdownEditor 组件 mount 时 push, 内部读 onSearchPanelOpenChangeRef。
 */
defineAction({
  id: 'editor.find',
  titleKey: 'preferences.shortcuts.action.editor.find.title',
  descriptionKey: 'preferences.shortcuts.action.editor.find.description',
  group: 'editor',
  scope: 'window',
  defaultBinding: {
    mac: 'Mod+F',
    windows: 'Mod+F',
    linux: 'Mod+F',
  },
  run: () => {
    return invokeHandler('editor.find');
  },
});

/**
 * Tiptap 编辑器 — 撤销 (undo)。
 *
 * scope: 'editor' — 仅当编辑器获得焦点时生效, 与 useShortcutScope('editor')
 * 配合; 弹窗/列表里按 ⌘Z 不会触发此 action, 走浏览器默认 (或 no-op)。
 */
defineAction({
  id: 'editor.undo',
  titleKey: 'preferences.shortcuts.action.editor.undo.title',
  descriptionKey: 'preferences.shortcuts.action.editor.undo.description',
  group: 'editor',
  scope: 'editor',
  defaultBinding: {
    mac: 'Mod+Z',
    windows: 'Mod+Z',
    linux: 'Mod+Z',
  },
  run: () => invokeHandler('editor.undo'),
});

/**
 * Tiptap 编辑器 — 重做 (redo)。
 *
 * Mac / Windows 主流约定都是 ⌘⇧Z (主键), ⌘Y 作为 Windows 习惯 (Word, IDE) 兜底。
 * 当前实现只绑 ⌘⇧Z, 用户在偏好里可自行加 ⌘Y 重绑。
 */
defineAction({
  id: 'editor.redo',
  titleKey: 'preferences.shortcuts.action.editor.redo.title',
  descriptionKey: 'preferences.shortcuts.action.editor.redo.description',
  group: 'editor',
  scope: 'editor',
  defaultBinding: {
    mac: 'Mod+Shift+Z',
    windows: 'Mod+Shift+Z',
    linux: 'Mod+Shift+Z',
  },
  run: () => invokeHandler('editor.redo'),
});

/**
 * 编辑器内块元素切换 — 8 个 action, 快捷键与 drag-context-menu 菜单项一致。
 *
 * scope: 'editor' — 与 editor.undo/redo 同款, 仅当编辑器获得焦点 (markdown-editor
 * 调 useShortcutScope('editor')) 时生效。 handler 通过 pushHandler 间接引用
 * 当前 mounted 的 editor 实例 (在 markdown-editor.tsx 里 push), 卸载时 pop。
 *
 * 全部走 `editor.chain().focus().toggleXxx()` — focus 保证即便焦点飘到
 * 标题输入框等也能切回编辑器应用命令。toggle 语义: 已是目标类型则还原成 paragraph,
 * 不是则切换。 与拖拽菜单 `applyMenuItem` 走的是同一组 Tiptap 命令。
 */

// ── 标题 1-4 ──
defineAction({
  id: 'editor.setHeading1',
  titleKey: 'preferences.shortcuts.action.editor.setHeading1.title',
  descriptionKey: 'preferences.shortcuts.action.editor.setHeading1.description',
  group: 'editor',
  scope: 'editor',
  defaultBinding: { mac: 'Mod+1', windows: 'Mod+1', linux: 'Mod+1' },
  run: () => invokeHandler('editor.setHeading1'),
});

defineAction({
  id: 'editor.setHeading2',
  titleKey: 'preferences.shortcuts.action.editor.setHeading2.title',
  descriptionKey: 'preferences.shortcuts.action.editor.setHeading2.description',
  group: 'editor',
  scope: 'editor',
  defaultBinding: { mac: 'Mod+2', windows: 'Mod+2', linux: 'Mod+2' },
  run: () => invokeHandler('editor.setHeading2'),
});

defineAction({
  id: 'editor.setHeading3',
  titleKey: 'preferences.shortcuts.action.editor.setHeading3.title',
  descriptionKey: 'preferences.shortcuts.action.editor.setHeading3.description',
  group: 'editor',
  scope: 'editor',
  defaultBinding: { mac: 'Mod+3', windows: 'Mod+3', linux: 'Mod+3' },
  run: () => invokeHandler('editor.setHeading3'),
});

defineAction({
  id: 'editor.setHeading4',
  titleKey: 'preferences.shortcuts.action.editor.setHeading4.title',
  descriptionKey: 'preferences.shortcuts.action.editor.setHeading4.description',
  group: 'editor',
  scope: 'editor',
  defaultBinding: { mac: 'Mod+4', windows: 'Mod+4', linux: 'Mod+4' },
  run: () => invokeHandler('editor.setHeading4'),
});

/** 块元素 → 正文 (paragraph)。 命名沿用 Tiptap `setParagraph` 命令。 */
defineAction({
  id: 'editor.setParagraph',
  titleKey: 'preferences.shortcuts.action.editor.setParagraph.title',
  descriptionKey: 'preferences.shortcuts.action.editor.setParagraph.description',
  group: 'editor',
  scope: 'editor',
  defaultBinding: { mac: 'Mod+0', windows: 'Mod+0', linux: 'Mod+0' },
  run: () => invokeHandler('editor.setParagraph'),
});

/**
 * 块元素 → 各类列表 — 与 drag-context-menu 的 listMenuItems 同序。
 *
 * 用 `Mod+Alt+7/8/9` 而非 Notion/Obsidian/Tiptap 默认的 `Mod+Shift+7/8/9`,
 * 后者会**双 toggle 互相抵消**: Tiptap StarterKit 的 bullet-list / ordered-list
 * / task-list 扩展内置了 Mod-Shift-7/8/9 的 keymap, 跑在 contenteditable
 * 目标阶段; 我的 ShortcutsProvider 跑在 window bubble 阶段, 晚于 Tiptap。
 * 同一按键被两处各 toggle 一次, 净结果 0, 看上去"没生效"。
 *
 * `Mod+Alt+7/8/9` 不在 Tiptap 内置 keymap 里 (它只用 Mod+Shift), 也少有
 * 主流 app 占这个 chord, Mac/Win/Linux 几乎零冲突。 数字 7/8/9 与之前的
 * 设定一致, 用户只需把"按 Shift"换成"按 Alt", 肌肉记忆保留。
 */
defineAction({
  id: 'editor.toggleBulletList',
  titleKey: 'preferences.shortcuts.action.editor.toggleBulletList.title',
  descriptionKey: 'preferences.shortcuts.action.editor.toggleBulletList.description',
  group: 'editor',
  scope: 'editor',
  defaultBinding: { mac: 'Mod+Alt+8', windows: 'Mod+Alt+8', linux: 'Mod+Alt+8' },
  run: () => invokeHandler('editor.toggleBulletList'),
});

defineAction({
  id: 'editor.toggleOrderedList',
  titleKey: 'preferences.shortcuts.action.editor.toggleOrderedList.title',
  descriptionKey: 'preferences.shortcuts.action.editor.toggleOrderedList.description',
  group: 'editor',
  scope: 'editor',
  defaultBinding: { mac: 'Mod+Alt+7', windows: 'Mod+Alt+7', linux: 'Mod+Alt+7' },
  run: () => invokeHandler('editor.toggleOrderedList'),
});

defineAction({
  id: 'editor.toggleTaskList',
  titleKey: 'preferences.shortcuts.action.editor.toggleTaskList.title',
  descriptionKey: 'preferences.shortcuts.action.editor.toggleTaskList.description',
  group: 'editor',
  scope: 'editor',
  defaultBinding: { mac: 'Mod+Alt+9', windows: 'Mod+Alt+9', linux: 'Mod+Alt+9' },
  run: () => invokeHandler('editor.toggleTaskList'),
});

// ── 行内格式 ──────────────────────────────────────────────

/**
 * 加粗 / 斜体 / 下划线。
 *
 * 文案直接复用 `editor.bubble.*` (气泡菜单同一组按钮), 不再新开一份
 * `preferences.shortcuts.action.*` —— 同一个概念两份文案迟早会漂。
 *
 * 键位与 Tiptap 扩展内置 keymap 保持一致 (Mod-b / Mod-i / Mod-u)。**不会双
 * 触发**: ShortcutsProvider 监听的是 window 的 **capture** 阶段, 命中后
 * preventDefault + stopPropagation, 事件到不了 ProseMirror 的 keydown
 * handler; 菜单加速键更早一步被 AppKit 吃掉, WebView 根本收不到。
 *
 * 进注册表的目的只有一个: 让菜单栏 / 命令面板能显示并执行它们。
 */
defineAction({
  id: 'editor.toggleBold',
  titleKey: 'editor.bubble.bold',
  group: 'editor',
  scope: 'editor',
  defaultBinding: { mac: 'Mod+B', windows: 'Mod+B', linux: 'Mod+B' },
  run: () => invokeHandler('editor.toggleBold'),
});

defineAction({
  id: 'editor.toggleItalic',
  titleKey: 'editor.bubble.italic',
  group: 'editor',
  scope: 'editor',
  defaultBinding: { mac: 'Mod+I', windows: 'Mod+I', linux: 'Mod+I' },
  run: () => invokeHandler('editor.toggleItalic'),
});

defineAction({
  id: 'editor.toggleUnderline',
  titleKey: 'editor.bubble.underline',
  group: 'editor',
  scope: 'editor',
  defaultBinding: { mac: 'Mod+U', windows: 'Mod+U', linux: 'Mod+U' },
  run: () => invokeHandler('editor.toggleUnderline'),
});

// ── 插入块 ────────────────────────────────────────────────

/**
 * 引用 / 代码块 / 表格 / 图片。
 *
 * 前三个是「把当前块换成目标块」, 走和 slash 菜单、拖拽菜单完全相同的实现
 * (`applyBlockquote` / `toggleCodeBlock` / `insertTableTemplate`), 因此列表
 * 项转引用、表格列宽自适应这些细节与 UI 入口一致。
 *
 * 图片走 `openFileDialog({ accept: 'image/*' })` —— 与 slash 菜单的「图片」
 * 同一条链路 (Tauri 原生选择器 / 浏览器 input[type=file]), 上传、落盘、
 * 插入由 attachment-link 扩展负责。
 *
 * 表格与图片没有默认键: Tiptap 本身不绑, 主流写作应用也没有统一惯例, 硬造
 * 一个只会占掉别人的 chord。
 */
defineAction({
  id: 'editor.toggleBlockquote',
  titleKey: 'editor.slash.label.quote',
  group: 'editor',
  scope: 'editor',
  // Tiptap blockquote 扩展内置的 keymap 就是 Mod-Shift-b, 保持一致。
  defaultBinding: { mac: 'Mod+Shift+B', windows: 'Mod+Shift+B', linux: 'Mod+Shift+B' },
  run: () => invokeHandler('editor.toggleBlockquote'),
});

defineAction({
  id: 'editor.toggleCodeBlock',
  titleKey: 'editor.slash.label.codeBlock',
  group: 'editor',
  scope: 'editor',
  // 同上: 代码块扩展内置 Mod-Alt-c。
  defaultBinding: { mac: 'Mod+Alt+C', windows: 'Mod+Alt+C', linux: 'Mod+Alt+C' },
  run: () => invokeHandler('editor.toggleCodeBlock'),
});

defineAction({
  id: 'editor.insertTable',
  titleKey: 'editor.slash.label.table',
  group: 'editor',
  scope: 'editor',
  defaultBinding: {},
  run: () => invokeHandler('editor.insertTable'),
});

defineAction({
  id: 'editor.insertImage',
  titleKey: 'editor.slash.label.image',
  group: 'editor',
  scope: 'editor',
  defaultBinding: {},
  run: () => invokeHandler('editor.insertImage'),
});

// ── 导航 ─────────────────────────────────────────────────

/**
 * 打开/关闭全局搜索 / 命令面板 (GlobalSearchCommand) — toggle 语义。
 *
 * 实现: dispatch `flowix:toggle-palette` 事件, MemoListServicesHost 监听后
 * `setSearchOpen(prev => !prev)`。沿用仓库里 `flowix:open-create-notebook` /
 * `flowix:request-delete-memo` 的 CustomEvent 解耦模式 — 命令面板的
 * 状态留在 memo-list 内部, 任何位置都能触发。
 *
 * scope: 'window' — 应用级命令, 编辑器或输入框聚焦时也可触发。
 */
defineAction({
  id: 'palette.search',
  titleKey: 'preferences.shortcuts.action.palette.search.title',
  descriptionKey: 'preferences.shortcuts.action.palette.search.description',
  group: 'navigation',
  scope: 'window',
  defaultBinding: {
    mac: 'Mod+K',
    windows: 'Mod+K',
    linux: 'Mod+K',
  },
  run: () => {
    window.dispatchEvent(new CustomEvent('flowix:toggle-palette'));
  },
});

/**
 * 打开偏好设置。
 *
 * ⌘, / Ctrl+, 是 macOS 与主流编辑器共同的「设置」键位 —— ⌘P 让给打印/导出
 * PDF。菜单里的入口在应用菜单 (见 features/shortcuts/menu-model.ts)。
 *
 * 打开独立的 Tauri 偏好窗口 (`windows.openPreferences`), 不复用 in-window
 * MenuBoard — 偏好窗口已经承担所有 settings tab, 跨窗口体验更一致。
 */
defineAction({
  id: 'menu.open',
  titleKey: 'preferences.shortcuts.action.menu.open.title',
  descriptionKey: 'preferences.shortcuts.action.menu.open.description',
  group: 'navigation',
  scope: 'window',
  defaultBinding: {
    mac: 'Mod+,',
    windows: 'Mod+,',
    linux: 'Mod+,',
  },
  run: () => {
    void windows.openPreferences();
  },
});

/**
 * 手动检查更新。
 *
 * 应用菜单 macOS 惯例位置 (关于之后、分隔线之前)。更新状态在
 * `features/shell/store/app-updater-store`, 这里只调它的窄入口
 * `requestAppUpdateCheck` —— 直接 import store 会把更新 UI 的依赖拖进首屏。
 *
 * 没有默认绑定: 它是一条低频菜单命令, 不值得占全局组合键。
 */
defineAction({
  id: 'app.update.check',
  titleKey: 'preferences.shortcuts.action.app.update.check.title',
  descriptionKey: 'preferences.shortcuts.action.app.update.check.description',
  group: 'system',
  scope: 'window',
  defaultBinding: {},
  run: () => {
    void requestAppUpdateCheck();
  },
});

/**
 * 打开偏好设置里的「键盘快捷键」页。
 *
 * 帮助菜单的入口: 所有快捷键的可读清单只有那一页有, 菜单里给一个直达。
 * 没有默认绑定 —— 它是一条菜单命令, 不值得再占一个全局组合键。
 */
defineAction({
  id: 'menu.shortcuts',
  titleKey: 'preferences.shortcuts.action.menu.shortcuts.title',
  descriptionKey: 'preferences.shortcuts.action.menu.shortcuts.description',
  group: 'system',
  scope: 'window',
  defaultBinding: {},
  run: () => {
    void windows.openPreferences('shortcuts');
  },
});

// ── Memo ──────────────────────────────────────────────────

/**
 * 新建 Memo。
 *
 * 实现: dispatch `flowix:create-memo` 事件, MemoListServicesHost 监听后调用
 * `handleCreateMemo` (含 `selectedNotebook` 守卫, 无当前 notebook 时静默
 * no-op, 不弹错)。这样:
 *  - 复用 memo-list 已有逻辑, 不复制代码
 *  - 按钮和快捷键走同一条路径
 *  - 命令面板接 listActions() 后也能直接调 run
 */
defineAction({
  id: 'memo.create',
  titleKey: 'preferences.shortcuts.action.memo.create.title',
  descriptionKey: 'preferences.shortcuts.action.memo.create.description',
  group: 'memo',
  scope: 'window',
  defaultBinding: {
    mac: 'Mod+N',
    windows: 'Mod+N',
    linux: 'Mod+N',
  },
  run: () => {
    window.dispatchEvent(new CustomEvent('flowix:create-memo'));
  },
});

/**
 * 新建笔记本。
 *
 * 实现: dispatch `flowix:open-create-notebook` 事件, MemoListServicesHost 监听后打开
 * 已有的新建笔记本弹窗。和状态栏下拉里的"新建笔记本"按钮走同一条路径。
 */
defineAction({
  id: 'notebook.create',
  titleKey: 'preferences.shortcuts.action.notebook.create.title',
  descriptionKey: 'preferences.shortcuts.action.notebook.create.description',
  group: 'memo',
  scope: 'window',
  defaultBinding: {
    mac: 'Mod+Alt+N',
    windows: 'Mod+Alt+N',
    linux: 'Mod+Alt+N',
  },
  run: () => {
    window.dispatchEvent(new CustomEvent('flowix:open-create-notebook'));
  },
});

/**
 * 切换笔记本下拉面板 (StatusBar 里的 NotebookSwitcher) — toggle 语义。
 *
 * 实现: dispatch `flowix:toggle-notebook-switcher` 事件, main-layout.tsx
 * 监听后 `setNotebookPopupOpen(prev => !prev)`。沿用 `palette.search` →
 * `flowix:toggle-palette` 的同款 CustomEvent 解耦模式 — 弹层 state 留在
 * main-layout 内部, 任何位置都能触发, actions.ts 不依赖 React。
 *
 * scope: 'window' — 应用级命令, 编辑器或输入框聚焦时也可触发。
 */
defineAction({
  id: 'notebook.switcher.toggle',
  titleKey: 'preferences.shortcuts.action.notebook.switcher.toggle.title',
  descriptionKey: 'preferences.shortcuts.action.notebook.switcher.toggle.description',
  group: 'memo',
  scope: 'window',
  defaultBinding: {
    mac: 'Mod+Shift+N',
    windows: 'Mod+Shift+N',
    linux: 'Mod+Shift+N',
  },
  run: () => {
    window.dispatchEvent(new CustomEvent('flowix:toggle-notebook-switcher'));
  },
});

// ── 文件 ──────────────────────────────────────────────────

/**
 * 文件菜单里的命令动作。
 *
 * 这一组全都是「菜单入口 + 可选的自定义快捷键」: 除了 ⌘O / ⌘P 这两个系统惯例,
 * 其余都不带默认绑定 —— 导入 / 导出 / 共享不值得占一个全局组合键, 但用户在
 * 偏好设置里仍然可以自己绑。
 *
 * run 只广播命令通道, 不 import 任何实现: actions.ts 在启动图里, 直接引用
 * 导出 / 打印 / 文件树会把编辑器和 PDF 排版整条依赖拖进首屏。
 */
type FileMenuActionId =
  | 'file.open'
  | 'file.share'
  | 'file.import.files'
  | 'file.import.folder'
  | 'file.export.markdown'
  | 'file.export.word'
  | 'file.export.pdf'
  | 'file.print';

function defineFileMenuAction(
  id: FileMenuActionId,
  kind: FileMenuCommandKind,
  options: { group: 'navigation' | 'memo' | 'system'; defaultBinding: Record<string, string> },
) {
  defineAction({
    id,
    titleKey: `preferences.shortcuts.action.${id}.title`,
    descriptionKey: `preferences.shortcuts.action.${id}.description`,
    group: options.group,
    scope: 'window',
    defaultBinding: options.defaultBinding,
    run: () => {
      requestFileMenuCommand(kind);
    },
  });
}

// ⌘O / ⌘P 是 macOS 与 Windows 共同的「打开 / 打印」, 没有比它们更合适的键。
defineFileMenuAction('file.open', 'open', {
  group: 'navigation',
  defaultBinding: { mac: 'Mod+O', windows: 'Mod+O', linux: 'Mod+O' },
});

defineFileMenuAction('file.share', 'share', { group: 'system', defaultBinding: {} });

defineFileMenuAction('file.import.files', 'import-files', { group: 'memo', defaultBinding: {} });

defineFileMenuAction('file.import.folder', 'import-folder', { group: 'memo', defaultBinding: {} });

defineFileMenuAction('file.export.markdown', 'export-markdown', { group: 'system', defaultBinding: {} });

defineFileMenuAction('file.export.word', 'export-word', { group: 'system', defaultBinding: {} });

defineFileMenuAction('file.export.pdf', 'export-pdf', { group: 'system', defaultBinding: {} });

// ⌘P 原本刻意留空 («⌘P 让给打印/导出 PDF»), 现在由打印占用。
defineFileMenuAction('file.print', 'print', {
  group: 'system',
  defaultBinding: { mac: 'Mod+P', windows: 'Mod+P', linux: 'Mod+P' },
});

// ── 视图 ──────────────────────────────────────────────────

/**
 * 循环切换主题: system → whale-blue → dark → mist → light → everforest → ayu-mirage → rose-pine-dawn → ember → ulysses → tokyo → system。
 *
 * scope: 'window' — 任意位置都生效, 包括 Tiptap 编辑器内部。 这是"切主题"
 * 操作的天然诉求: 用户在编辑 memo 时也想切。`⌘⌥T` / `Ctrl+Alt+T` 是双修饰
 * 组合, 在 input / contenteditable 里误触概率极低, 优先级 > 防误触。
 *
 * 直接调 `useUserSettingsStore.getState()` — zustand store 的 getState() 是
 * 非 React 上下文 API, 适合在 action.run 这种"非组件"位置调用。
 * 写入走 store 自带的 200ms debounce 落盘, 不需要这里 await。
 */
defineAction({
  id: 'history.back',
  titleKey: 'preferences.shortcuts.action.history.back.title',
  descriptionKey: 'preferences.shortcuts.action.history.back.description',
  group: 'navigation',
  scope: 'window',
  // ⌘[ / ⌘] 是 macOS 的后退/前进正统键; ⌥←/⌥→ 作为附加绑定保留,
  // 老用户肌肉记忆不受影响 (resolveBindings 会让两者都生效)。
  defaultBinding: {
    mac: 'Mod+[',
    windows: 'Alt+ArrowLeft',
    linux: 'Alt+ArrowLeft',
  },
  alternateBindings: {
    mac: ['Alt+ArrowLeft'],
  },
  run: () => {
    void (useWorkspaceFocusStore.getState().focusedColumnId === 'column-2' ? navigateBrowserColumnHistory('back') : navigateDocumentHistory('back'));
  },
});

defineAction({
  id: 'history.forward',
  titleKey: 'preferences.shortcuts.action.history.forward.title',
  descriptionKey: 'preferences.shortcuts.action.history.forward.description',
  group: 'navigation',
  scope: 'window',
  defaultBinding: {
    mac: 'Mod+]',
    windows: 'Alt+ArrowRight',
    linux: 'Alt+ArrowRight',
  },
  alternateBindings: {
    mac: ['Alt+ArrowRight'],
  },
  run: () => {
    void (useWorkspaceFocusStore.getState().focusedColumnId === 'column-2' ? navigateBrowserColumnHistory('forward') : navigateDocumentHistory('forward'));
  },
});

defineAction({
  id: 'theme.toggle',
  titleKey: 'preferences.shortcuts.action.theme.toggle.title',
  descriptionKey: 'preferences.shortcuts.action.theme.toggle.description',
  group: 'view',
  scope: 'window',
  defaultBinding: {
    mac: 'Mod+Alt+T',
    windows: 'Mod+Alt+T',
    linux: 'Mod+Alt+T',
  },
  run: () => {
    const current = getThemePreference();
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const next = nextVisibleTheme(current, prefersDark);
    void setThemePreference(next).then((applied) => {
      // A locked member theme should not stall the cycle. Skip the rest of the
      // member-only group after the membership check fails.
      if (!applied && isMemberTheme(next)) {
        void setThemePreference(nextVisibleTheme(next, prefersDark, true));
      }
    });
  },
});

/**
 * 切换 memo 列表 (左栏) 的显示与隐藏。
 *
 * scope: 'window' — 应用级视图切换, 编辑器或输入框聚焦时也可触发。
 *
 * 实现: 调 useSettingsStore.toggleMemoListVisible()。 状态在 lib/store/settings-store.ts,
 * zustand persist 到 localStorage (key: 'flowix-settings') — 关闭重开仍记住选择。
 * `main-layout.tsx:600, 619` 观察这个字段并控制左栏挂载/卸载。
 */
defineAction({
  id: 'panel.memoList.toggle',
  titleKey: 'preferences.shortcuts.action.panel.memoList.toggle.title',
  descriptionKey: 'preferences.shortcuts.action.panel.memoList.toggle.description',
  group: 'view',
  scope: 'window',
  defaultBinding: {
    mac: 'Mod+L',
    windows: 'Mod+L',
    linux: 'Mod+L',
  },
  run: () => {
    useSettingsStore.getState().toggleMemoListVisible();
  },
});

/**
 * 切换文档属性面板。
 *
 * 与标题栏的按钮走同一个 store 开关 (settings-store 的 propertiesVisible),
 * 这里只多一个菜单入口。故意不给默认快捷键: ⌥⌘P 一类组合在输入法里容易
 * 误触, 真正常用的入口是菜单。
 */
defineAction({
  id: 'panel.properties.toggle',
  titleKey: 'preferences.shortcuts.action.panel.properties.toggle.title',
  descriptionKey: 'preferences.shortcuts.action.panel.properties.toggle.description',
  group: 'view',
  scope: 'window',
  defaultBinding: {},
  run: () => {
    useSettingsStore.getState().togglePropertiesVisible();
  },
});

// ── 系统 (弹窗) ──────────────────────────────────────────

/**
 * 模态弹窗 — 取消 (Escape)。
 *
 * scope: 'dialog' — 仅当有模态弹窗处于打开状态时 (useShortcutScope('dialog')
 * 在弹窗 mount 时 push) 才生效。多个弹窗嵌套时, 栈顶弹窗的 cancel handler
 * 优先 (pushHandler 是 LIFO 栈)。
 */
defineAction({
  id: 'dialog.cancel',
  titleKey: 'preferences.shortcuts.action.dialog.cancel.title',
  descriptionKey: 'preferences.shortcuts.action.dialog.cancel.description',
  group: 'system',
  scope: 'dialog',
  defaultBinding: {
    mac: 'Escape',
    windows: 'Escape',
    linux: 'Escape',
  },
  run: () => invokeHandler('dialog.cancel'),
});

/**
 * 模态弹窗 — 确认 (Enter)。
 *
 * 与 dialog.cancel 同 scope; 注意 Enter 单独可成 chord (parser 的 STANDALONE_KEYS
 * 包含 'enter')。handler 内部要自己防御: 焦点在 input/textarea/contenteditable
 * 时不应触发 (避免吃掉用户的换行/提交)。
 */
defineAction({
  id: 'dialog.confirm',
  titleKey: 'preferences.shortcuts.action.dialog.confirm.title',
  descriptionKey: 'preferences.shortcuts.action.dialog.confirm.description',
  group: 'system',
  scope: 'dialog',
  defaultBinding: {
    mac: 'Enter',
    windows: 'Enter',
    linux: 'Enter',
  },
  run: () => invokeHandler('dialog.confirm'),
});
