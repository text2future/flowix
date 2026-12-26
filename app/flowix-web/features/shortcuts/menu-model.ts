/**
 * 原生菜单模型 —— 「注册表 + i18n + 实时状态」合成一份可渲染的菜单树。
 *
 * 为什么模型在 JS 侧: 菜单文案与加速键的真源都在前端 (i18n 分片 + 快捷键
 * 注册表)。以前 Rust 里另存一份 zh/en 文案表, 于是切语言要重建、用户改键却
 * 不生效 (菜单仍旧按住旧键), 两边迟早对不上。现在 Rust 只负责把这份模型变成
 * NSMenu, 自己不再有任何文案常量。
 *
 * 只收「已有入口」: 注册表里存在、且 UI 里已有触发路径的动作才接进菜单;
 * 解析不到动作时 build 会直接丢掉该项。文件菜单的打开 / 导入 / 导出 / 打印 /
 * 共享同样遵守这条 —— 它们的动作只广播命令通道, 实现仍然留在拥有上下文的
 * feature 里 (见 `features/shortcuts/file-menu-command.ts`)。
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
import type { AppMenuModel, AppMenuNode, ShareServiceOption } from '@platform/tauri/client';

import { SHARE_SERVICE_ACTION_PREFIX, SHARE_SERVICE_ICON_PREFIX } from './file-menu-command';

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
  /**
   * 当前文档能用的系统共享渠道 (AirDrop / 邮件 / 信息 …), 由 Rust 侧按真实
   * 文件问出来。空数组时「共享」退回一个普通入口 (由 picker 自己弹面板)。
   */
  shareServices?: ShareServiceOption[];
  /**
   * 是否有打开的文档 (主栏)。没有文档时编辑器不存在, 格式菜单的全部动作以及
   * 撤销 / 重做这些「只在编辑器内生效」的编辑项都会灰掉。
   *
   * 缺省为 true: 没有显式传这条信息时保持旧行为 (全可用), 免得测试或将来新
   * 的调用方在不知情的情况下把菜单禁掉一半。
   */
  hasDocument?: boolean;
  /** 查找跟随激活的栏，缺省时使用主栏文档状态。 */
  canFind?: boolean;
}

/**
 * 构造整份菜单。返回 null 的项表示动作没注册 (例如被删掉的历史 id), 直接不渲染。
 */
export function buildAppMenuModel(input: AppMenuModelInput): AppMenuModel {
  const { language, overrides } = input;
  const t = (key: I18nKey, params?: Record<string, string | number>) =>
    translate(language, key, params);

  /**
   * 有没有打开的文档 —— 也就是编辑器是否存在。
   *
   * 「只在编辑器里才生效」的那些菜单项 (格式菜单、撤销 / 重做 / 查找) 全按它
   * 决定是否灰掉: 它们的 handler 都带 isActive (编辑器是否持有焦点), 编辑器不
   * 在时点了也是静默无操作, 灰掉比让用户点了没反应清楚。
   *
   * 缺省 true: 没有显式传这条信息时保持旧行为 (全可用), 免得测试或将来新的
   * 调用方在不知情的情况下把菜单禁掉一半。
   */
  const hasDocument = input.hasDocument ?? true;
  const canFind = input.canFind ?? hasDocument;

  /** 动作项: 文案默认取动作自己的 title, 菜单里读着别扭的用 labelKey 覆盖。 */
  const item = (actionId: string, labelKey?: I18nKey, icon?: string): AppMenuNode | null => {
    const action = getAction(actionId);
    if (!action) return null;
    return {
      kind: 'item',
      action: actionId,
      label: t(labelKey ?? action.titleKey),
      accelerator: acceleratorOf(actionId, overrides),
      ...(icon ? { icon } : {}),
    };
  };

  /**
   * 需要「有一篇打开的文档」才有意义的动作项: 没有文档时灰掉 (菜单项本身保留)。
   *
   * 这类动作点了要么静默无操作 (格式 / 查找, handler 的 isActive 为假), 要么
   * 弹一句「没有可导出的文档」。灰掉比让用户点了才知道更直接。
   */
  const documentItem = (actionId: string, labelKey?: I18nKey, enabled = hasDocument): AppMenuNode | null => {
    const node = item(actionId, labelKey);
    // `item` 的静态返回类型是整个 AppMenuNode 联合, 这里收窄回 item 才加得进
    // enabled (子菜单没有这个字段)。
    if (!node || node.kind !== 'item' || enabled) return node;
    return { ...node, enabled: false };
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
   *
   * enabled 只对编辑器专属的那对 (撤销 / 重做) 传: 剪切 / 复制 / 粘贴 / 全选
   * 走 Cocoa responder chain, 在任何聚焦的输入框 (搜索框、标题、设置窗) 里都
   * 有意义, 不该跟着文档一起灰掉。
   */
  const nativeEdit = (
    command: 'undo' | 'redo' | 'cut' | 'copy' | 'paste' | 'selectAll',
    labelKey: I18nKey,
    fallbackAccelerator: string,
    actionId?: string,
    enabled = true,
  ): AppMenuNode => ({
    kind: 'nativeEdit',
    command,
    label: t(labelKey),
    accelerator: (actionId ? acceleratorOf(actionId, overrides) : undefined) ?? fallbackAccelerator,
    ...(enabled ? {} : { enabled: false }),
  });

  const submenu = (label: string, children: (AppMenuNode | null)[], role?: 'window' | 'help'): AppMenuNode => ({
    kind: 'submenu',
    label,
    ...(role ? { role } : {}),
    children: children.filter((child): child is AppMenuNode => child !== null),
  });

  /**
   * 只由动作组成的子菜单。动作没注册时不要留下一个空壳 —— 菜单栏里点开一个
   * 什么都没有的子菜单, 比少一个入口更像 bug。
   */
  const actionSubmenu = (labelKey: I18nKey, children: (AppMenuNode | null)[]): AppMenuNode | null => {
    const nodes = children.filter((child): child is AppMenuNode => child !== null);
    return nodes.length > 0 ? submenu(t(labelKey), nodes) : null;
  };

  const isMac = getPlatform() === 'mac';
  // macOS 在这里放的是 SF Symbol 名, Rust 侧按名字取系统图标 (见
  // `app/native_menu.rs` 的 icon pass)。符号缺失时该菜单项退回纯文字, 不会
  // 变成空白图标位。Windows / Linux 没有这条菜单栏, 忽略该字段。
  const about: AppMenuNode = {
    kind: 'predefined',
    name: 'about',
    label: t('menu.app.about', { name: PRODUCT_NAME }),
    icon: 'info.circle',
  };

  const appMenu = submenu(PRODUCT_NAME, [
    about,
    item('app.update.check', 'menu.app.checkUpdates', 'arrow.triangle.2.circlepath'),
    { kind: 'separator' },
    item('menu.open', 'menu.app.settings', 'gearshape'),
    { kind: 'separator' },
    { kind: 'predefined', name: 'services', label: t('menu.app.services') },
    { kind: 'separator' },
    { kind: 'predefined', name: 'hide', label: t('menu.app.hide', { name: PRODUCT_NAME }) },
    { kind: 'predefined', name: 'hideOthers', label: t('menu.app.hideOthers') },
    { kind: 'predefined', name: 'showAll', label: t('menu.app.showAll') },
    { kind: 'separator' },
    { kind: 'predefined', name: 'quit', label: t('menu.app.quit', { name: PRODUCT_NAME }) },
  ]);

  // 文件菜单按 macOS 习惯分层: 新建笔记 / 新建笔记本 / 切换笔记本 → 打开 →
  // 共享 → 导入 → 导出 → 打印 → 关闭。导入 / 导出 / 共享各自有多个目标, 收进
  // 子菜单; 打开 / 打印是单一动作, 直接平铺。共享只在 macOS 出现 —— 它调的是
  // 系统共享渠道。
  const shareServices = input.shareServices ?? [];
  const shareMenu: AppMenuNode | null =
    shareServices.length > 0
      ? submenu(
          t('menu.file.share'),
          shareServices.map((service) => ({
            kind: 'item' as const,
            action: `${SHARE_SERVICE_ACTION_PREFIX}${service.key}`,
            label: service.label,
            // 系统给这个渠道画好的彩色图标 (AirDrop / 邮件 / 信息 …)。图标本身
            // 是 NSImage, 传不过 JSON, 所以这里只写 key, 由 Rust 侧在列渠道时
            // 缓存好并取用 —— 于是菜单和系统自己的共享子菜单长得一样。
            icon: `${SHARE_SERVICE_ICON_PREFIX}${service.key}`,
          })),
        )
      : // 拿不到渠道 (没有文档 / 系统不返回) 时保留一个普通入口: picker 自己
        // 会弹面板, 比一个点开是空的子菜单好。
        item('file.share', 'menu.file.share');

  const fileMenu = submenu(t('menu.file'), [
    item('memo.create', 'menu.file.newNote'),
    { kind: 'separator' },
    item('notebook.create', 'menu.file.newNotebook'),
    item('notebook.switcher.toggle', 'menu.file.switchNotebook'),
    { kind: 'separator' },
    item('file.open', 'menu.file.open'),
    isMac ? shareMenu : null,
    actionSubmenu('menu.file.import', [
      item('file.import.files', 'menu.file.importFiles'),
      item('file.import.folder', 'menu.file.importFolder'),
    ]),
    actionSubmenu('menu.file.export', [
      // 导出必须有文档: 没有时三项一起灰掉 (导入不需要, 它就是把文件拿进来)。
      documentItem('file.export.markdown', 'menu.file.exportMarkdown'),
      documentItem('file.export.word', 'menu.file.exportWord'),
      documentItem('file.export.pdf', 'menu.file.exportPdf'),
    ]),
    item('file.print', 'menu.file.print'),
    { kind: 'separator' },
    { kind: 'predefined', name: 'closeWindow', label: t('menu.window.close') },
  ]);

  const editMenu = submenu(t('menu.edit'), [
    // 撤销 / 重做只在编辑器有内容时才成立 (没有文档 → 没有历史可走)。
    nativeEdit('undo', 'menu.edit.undo', 'CmdOrCtrl+Z', 'editor.undo', hasDocument),
    nativeEdit('redo', 'menu.edit.redo', 'CmdOrCtrl+Shift+Z', 'editor.redo', hasDocument),
    { kind: 'separator' },
    // 剪贴板没有注册表动作: 三条固定 chord 由 native-edit-menu-bridge 认领,
    // 无表面认领时回落到 Cocoa 的 responder chain —— 因此不随文档状态禁用。
    nativeEdit('cut', 'menu.edit.cut', 'CmdOrCtrl+X'),
    nativeEdit('copy', 'menu.edit.copy', 'CmdOrCtrl+C'),
    nativeEdit('paste', 'menu.edit.paste', 'CmdOrCtrl+V'),
    nativeEdit('selectAll', 'menu.edit.selectAll', 'CmdOrCtrl+A', 'editor.selectAll'),
    { kind: 'separator' },
    // 查找是编辑器里的查找栏, 与格式菜单同一类。
    documentItem('editor.find', 'menu.edit.find', canFind),
  ]);

  // 顺序按「先选中改什么, 再插入什么」: 行内格式 → 块级 → 列表 → 独立的
  // 块插入 (引用 / 代码块) → 结构化内容 (表格 / 图片)。与 Word / Pages 的
  // 格式菜单分组习惯一致, 也把 ⌘B/I/U 这三个最常用键放在最靠上的位置。
  //
  // 没有文档时每个动作项都是灰的, 但菜单仍然展开 —— 用户还能看到这里有什么,
  // 只是点不了; 子菜单本身不禁用, 否则连「有哪些格式」都看不到。
  const formatMenu = submenu(t('menu.format'), [
    documentItem('editor.toggleBold'),
    documentItem('editor.toggleItalic'),
    documentItem('editor.toggleUnderline'),
    { kind: 'separator' },
    documentItem('editor.setParagraph'),
    documentItem('editor.setHeading1'),
    documentItem('editor.setHeading2'),
    documentItem('editor.setHeading3'),
    documentItem('editor.setHeading4'),
    { kind: 'separator' },
    documentItem('editor.toggleOrderedList'),
    documentItem('editor.toggleBulletList'),
    documentItem('editor.toggleTaskList'),
    { kind: 'separator' },
    documentItem('editor.toggleBlockquote'),
    documentItem('editor.toggleCodeBlock'),
    { kind: 'separator' },
    documentItem('editor.insertTable'),
    documentItem('editor.insertImage', 'menu.format.image'),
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
