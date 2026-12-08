/**
 * 原生菜单文案（macOS 菜单栏 / Windows 菜单条）。
 *
 * 菜单以前在 `app/native_menu.rs` 里另存一份 zh/en 表，切语言要整份重建、
 * 用户改键也不生效。现在文案统一留在 i18n：`features/shortcuts/menu-model.ts`
 * 把注册表 + 本表合成模型，Rust 只负责渲染。
 *
 * 主表行数被千行闸门冻结，新文案放这里的分片，在 locales.ts 与主表合并。
 */
const menuZhCN = {
  'menu.app.about': '关于 {name}',
  'menu.app.settings': '设置…',
  'menu.app.services': '服务',
  'menu.app.hide': '隐藏 {name}',
  'menu.app.hideOthers': '隐藏其他',
  'menu.app.showAll': '显示全部',
  'menu.app.quit': '退出 {name}',

  'menu.file': '文件',
  'menu.file.newNote': '新建笔记',
  'menu.file.newNotebook': '新建笔记本',
  'menu.file.switchNotebook': '切换笔记本',

  'menu.edit': '编辑',
  'menu.edit.undo': '撤销',
  'menu.edit.redo': '重做',
  'menu.edit.cut': '剪切',
  'menu.edit.copy': '拷贝',
  'menu.edit.paste': '粘贴',
  'menu.edit.selectAll': '全选',
  'menu.edit.find': '查找…',

  'menu.format': '格式',
  // 加粗/斜体/下划线/引用/代码块/表格 直接复用 editor.* 的既有文案, 只有
  // 图片需要单独一条 —— 它会弹出文件选择器, 按 macOS HIG 要带省略号。
  'menu.format.image': '图片…',

  'menu.view': '显示',
  'menu.view.commandPalette': '命令面板…',
  'menu.view.toggleSidebar': '显示侧边栏',
  'menu.view.toggleProperties': '显示属性面板',
  'menu.view.nextTheme': '切换主题',
  'menu.view.fullscreen': '进入全屏幕',

  'menu.window': '窗口',
  'menu.window.minimize': '最小化',
  'menu.window.zoom': '缩放',
  'menu.window.close': '关闭窗口',
  'menu.window.bringAllToFront': '前置全部窗口',

  'menu.help': '帮助',
  'menu.help.shortcuts': '键盘快捷键',

  // 这一版新接入的动作 (主表冻结, 文案随菜单一起放分片)。
  'preferences.shortcuts.action.menu.shortcuts.title': '打开键盘快捷键设置',
  'preferences.shortcuts.action.menu.shortcuts.description': '跳到偏好设置里的键盘快捷键页',
  'preferences.shortcuts.action.panel.properties.toggle.title': '显示/隐藏属性面板',
  'preferences.shortcuts.action.panel.properties.toggle.description':
    '切换文档属性面板的显隐',
};

export default menuZhCN;
