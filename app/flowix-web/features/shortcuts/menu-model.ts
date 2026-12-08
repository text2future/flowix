/**
 * 原生菜单模型 —— 「注册表 + i18n + 实时状态」合成一份可渲染的菜单树。
 *
 * 为什么模型在 JS 侧: 菜单文案与加速键的真源都在前端 (i18n 分片 + 快捷键
 * 注册表)。以前 Rust 里另存一份 zh/en 文案表, 于是切语言要重建、用户改键却
 * 不生效 (菜单仍旧按住旧键), 两边迟早对不上。现在 Rust 只负责把这份模型变成
 * NSMenu, 自己不再有任何文案常量。
 *
 * 只收「已有入口」: 这一版只把注册表里已经存在、且 UI 中已有触发的动作接进
 * 菜单; 需要新后端能力 (导入 / 导出 / 最近使用 / 新建文件夹 …) 的项没有实现,
 * 不要在这里凭空调一个不存在的 actionId —— 解析不到动作时 build 会直接丢掉该项。
 *
 * 已知取舍: 菜单加速键由 AppKit 在 responder chain 之前消费, 因此它不经过
 * ShortcutsProvider 的 scope 栈。⌘1-4 这类原本只在编辑器内生效的组合, 进了
 * 菜单后在任何焦点下都会走到 action.run —— 但编辑器类动作的 handler 带
 * `isActive`(当前编辑器是否持有焦点), 未持有时 invokeHandler 返回 false, 菜单
 * 项表现为无操作。仍有差别的是 no-input 类动作 (⌘N / ⌘K …): 它们现在在输入框
 * 里也会触发。
 */

import { translate, type AppLanguage, type I18nKey } from '@/lib/i18n';
import { getAction, getPlatform, resolveBinding, type ShortcutOverrides } from '@/lib/shortcuts';
import type { AppMenuModel, AppMenuNode } from '@platform/tauri/client';

/** 应用菜单里显示的产品名 (macOS 惯例是 App 名, 与 bundle 名一致)。 */
const PRODUCT_NAME = 'Flowix';

/** 注册表里的修饰键 → muda (Tauri 底层) 认识的加速键词法。 */
const MODIFIER_TO_ACCELERATOR: Record<string, string> = {
  mod: 'CmdOrCtrl',
  cmd: 'CmdOrCtrl',
  command: 'CmdOrCtrl',
  meta: 'CmdOrCtrl',
  ctrl: 'Control',
  control: 'Control',
  alt: 'Alt',
  option: 'Alt',
  opt: 'Alt',
  shift: 'Shift',
};

/** 注册表里归一化的键名 → muda 的命名键。单字符键走大写原样。 */
const NAMED_KEY_TO_ACCELERATOR: Record<string, string> = {
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  escape: 'Escape',
  enter: 'Enter',
  space: 'Space',
  backspace: 'Backspace',
  delete: 'Delete',
  tab: 'Tab',
};

/**
 * 把注册表的 chord 字符串 ('Mod+Alt+8') 翻译成 muda 的加速键 ('CmdOrCtrl+Alt+8')。
 *
 * 任一 token 不认识就返回 undefined —— 宁可在菜单里少显示一个快捷键, 也不要
 * 让系统注册一个和真实按键不一致的组合。
 */
export function toNativeAccelerator(chordString: string | null | undefined): string | undefined {
  if (!chordString) return undefined;
  const parts = chordString.split('+').map((part) => part.trim()).filter(Boolean);
  const key = parts.pop();
  if (!key) return undefined;
  const modifiers: string[] = [];
  for (const part of parts) {
    const modifier = MODIFIER_TO_ACCELERATOR[part.toLowerCase()];
    if (!modifier) return undefined;
    modifiers.push(modifier);
  }
  const normalized = key.toLowerCase();
  const acceleratorKey =
    key.length === 1 ? key.toUpperCase() : (NAMED_KEY_TO_ACCELERATOR[normalized] ?? key.toUpperCase());
  return [...modifiers, acceleratorKey].join('+');
}

function acceleratorOf(
  actionId: string,
  overrides: ShortcutOverrides,
): string | undefined {
  return toNativeAccelerator(resolveBinding(actionId, overrides).chordString);
}

export interface AppMenuModelInput {
  language: AppLanguage;
  overrides: ShortcutOverrides;
  sidebarVisible: boolean;
  propertiesVisible: boolean;
}

/**
 * 构造整份菜单。返回 null 的项表示动作没注册 (例如被删掉的历史 id), 直接不渲染。
 */
export function buildAppMenuModel(input: AppMenuModelInput): AppMenuModel {
  const { language, overrides } = input;
  const t = (key: I18nKey, params?: Record<string, string | number>) =>
    translate(language, key, params);

  /** 动作项: 文案默认取动作自己的 title, 菜单里读着别扭的用 labelKey 覆盖。 */
  const item = (actionId: string, labelKey?: I18nKey): AppMenuNode | null => {
    const action = getAction(actionId);
    if (!action) return null;
    return {
      kind: 'item',
      action: actionId,
      label: t(labelKey ?? action.titleKey),
      accelerator: acceleratorOf(actionId, overrides),
    };
  };

  const check = (
    actionId: string,
    labelKey: I18nKey,
    checked: boolean,
  ): AppMenuNode | null => {
    if (!getAction(actionId)) return null;
    return {
      kind: 'check',
      action: actionId,
      label: t(labelKey),
      accelerator: acceleratorOf(actionId, overrides),
      checked,
    };
  };

  /**
   * 原生编辑项: Cocoa 预设版本会吞掉加速键, 只能走自定义项 + WebView 转发。
   *
   * 加速键优先跟着注册表走 (用户改了 editor.undo 的键, 菜单必须跟着改);
   * 注册表里没有对应动作时退回系统惯例, 免得菜单里出现一个没有快捷键的「撤销」。
   */
  const nativeEdit = (
    command: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll',
    labelKey: I18nKey,
    fallbackAccelerator: string,
    actionId?: string,
  ): AppMenuNode => ({
    kind: 'nativeEdit',
    command,
    label: t(labelKey),
    accelerator: (actionId ? acceleratorOf(actionId, overrides) : undefined) ?? fallbackAccelerator,
  });

  const submenu = (label: string, children: (AppMenuNode | null)[], role?: 'window' | 'help'): AppMenuNode => ({
    kind: 'submenu',
    label,
    ...(role ? { role } : {}),
    children: children.filter((child): child is AppMenuNode => child !== null),
  });

  const isMac = getPlatform() === 'mac';
  const about: AppMenuNode = {
    kind: 'predefined',
    name: 'about',
    label: t('menu.app.about', { name: PRODUCT_NAME }),
  };

  const appMenu = submenu(PRODUCT_NAME, [
    about,
    { kind: 'separator' },
    item('menu.open', 'menu.app.settings'),
    { kind: 'separator' },
    { kind: 'predefined', name: 'services', label: t('menu.app.services') },
    { kind: 'separator' },
    { kind: 'predefined', name: 'hide', label: t('menu.app.hide', { name: PRODUCT_NAME }) },
    { kind: 'predefined', name: 'hideOthers', label: t('menu.app.hideOthers') },
    { kind: 'predefined', name: 'showAll', label: t('menu.app.showAll') },
    { kind: 'separator' },
    { kind: 'predefined', name: 'quit', label: t('menu.app.quit', { name: PRODUCT_NAME }) },
  ]);

  const fileMenu = submenu(t('menu.file'), [
    item('memo.create', 'menu.file.newNote'),
    item('notebook.create', 'menu.file.newNotebook'),
    item('notebook.switcher.toggle', 'menu.file.switchNotebook'),
    { kind: 'separator' },
    { kind: 'predefined', name: 'closeWindow', label: t('menu.window.close') },
  ]);

  const editMenu = submenu(t('menu.edit'), [
    nativeEdit('undo', 'menu.edit.undo', 'CmdOrCtrl+Z', 'editor.undo'),
    nativeEdit('redo', 'menu.edit.redo', 'CmdOrCtrl+Shift+Z', 'editor.redo'),
    { kind: 'separator' },
    // 剪贴板没有注册表动作: 三条固定 chord 由 native-edit-menu-bridge 认领,
    // 无表面认领时回落到 Cocoa 的 responder chain。
    nativeEdit('cut', 'menu.edit.cut', 'CmdOrCtrl+X'),
    nativeEdit('copy', 'menu.edit.copy', 'CmdOrCtrl+C'),
    nativeEdit('paste', 'menu.edit.paste', 'CmdOrCtrl+V'),
    nativeEdit('selectAll', 'menu.edit.selectAll', 'CmdOrCtrl+A', 'editor.selectAll'),
    { kind: 'separator' },
    item('editor.find', 'menu.edit.find'),
  ]);

  // 顺序按「先选中改什么, 再插入什么」: 行内格式 → 块级 → 列表 → 独立的
  // 块插入 (引用 / 代码块) → 结构化内容 (表格 / 图片)。与 Word / Pages 的
  // 格式菜单分组习惯一致, 也把 ⌘B/I/U 这三个最常用键放在最靠上的位置。
  const formatMenu = submenu(t('menu.format'), [
    item('editor.toggleBold'),
    item('editor.toggleItalic'),
    item('editor.toggleUnderline'),
    { kind: 'separator' },
    item('editor.setParagraph'),
    item('editor.setHeading1'),
    item('editor.setHeading2'),
    item('editor.setHeading3'),
    item('editor.setHeading4'),
    { kind: 'separator' },
    item('editor.toggleOrderedList'),
    item('editor.toggleBulletList'),
    item('editor.toggleTaskList'),
    { kind: 'separator' },
    item('editor.toggleBlockquote'),
    item('editor.toggleCodeBlock'),
    { kind: 'separator' },
    item('editor.insertTable'),
    item('editor.insertImage', 'menu.format.image'),
  ]);

  const viewMenu = submenu(t('menu.view'), [
    item('palette.search', 'menu.view.commandPalette'),
    { kind: 'separator' },
    check('panel.memoList.toggle', 'menu.view.toggleSidebar', input.sidebarVisible),
    check('panel.properties.toggle', 'menu.view.toggleProperties', input.propertiesVisible),
    { kind: 'separator' },
    item('history.back'),
    item('history.forward'),
    { kind: 'separator' },
    item('theme.toggle', 'menu.view.nextTheme'),
    { kind: 'separator' },
    { kind: 'predefined', name: 'fullscreen', label: t('menu.view.fullscreen') },
  ]);

  const windowMenu = submenu(
    t('menu.window'),
    [
      { kind: 'predefined', name: 'minimize', label: t('menu.window.minimize') },
      { kind: 'predefined', name: 'zoom', label: t('menu.window.zoom') },
      { kind: 'separator' },
      ...(isMac
        ? ([{ kind: 'predefined', name: 'bringAllToFront', label: t('menu.window.bringAllToFront') }] as AppMenuNode[])
        : []),
      // 「关闭窗口」只留在文件菜单: 两条同 chord (⌘W) 的 predefined 项里
      // AppKit 只会命中靠前的那条, 窗口菜单再放一条纯属重复。
    ],
    'window',
  );

  const helpMenu = submenu(
    t('menu.help'),
    [
      item('menu.shortcuts', 'menu.help.shortcuts'),
      // macOS 的「关于」在应用菜单里, 其它平台按惯例放帮助末尾。
      ...(isMac ? [] : [{ kind: 'separator' } as AppMenuNode, about]),
    ],
    'help',
  );

  return {
    items: [
      // macOS 的第一个子菜单就是应用菜单 (AppKit 固定行为), 其它平台不能有。
      ...(isMac ? [appMenu] : []),
      fileMenu,
      editMenu,
      formatMenu,
      viewMenu,
      windowMenu,
      helpMenu,
    ],
  };
}
