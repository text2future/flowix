/**
 * 文件菜单的命令通道。
 *
 * 菜单项只表达「用户点了哪个意图」，实现留在真正拥有上下文的 feature 里:
 *
 * - `open`      → shell: 系统文件选择器 + 工作区打开
 * - `import-*`  → memo 文件树: 它自己持有 notebook 与 refresh
 * - `export-*`  → 主栏文档命令 (useDocumentCommands)
 * - `print` / `share` → 主栏文档命令 + 原生面板
 * - `share:<渠道>` → 同一个接收端, 用菜单里选定的系统渠道直接发
 *
 * 为什么不直接 import: `actions.ts` 位于启动图里, 一旦在这里引用导出 / 打印
 * 的实现, 编辑器、PDF 排版、文件树整条依赖都会被拖进首屏 chunk。通道只传
 * 一个字符串 kind, 订阅方各自过滤。
 */

export const FILE_MENU_COMMAND_EVENT = 'flowix:file-menu-command';

/** 共享渠道菜单项的 action id 前缀: `file.share:<渠道标题>`。 */
export const SHARE_SERVICE_ACTION_PREFIX = 'file.share:';

/** 原生菜单点了某个共享渠道后, 由 AppMenuBridge 转发的意图事件。 */
export const SHARE_SERVICE_COMMAND_EVENT = 'flowix:share-service';

/**
 * 共享渠道图标的写法: `share:<渠道>`。
 *
 * 渠道图标是系统的 `NSImage`, 没法跟着菜单模型走 JSON, 所以模型里只留一个
 * 引用, Rust 侧在列渠道时把图缓存好, 图标 pass 按这个名字取。
 */
export const SHARE_SERVICE_ICON_PREFIX = 'share:';

export type FileMenuCommandKind =
  | 'open'
  | 'share'
  | 'import-files'
  | 'import-folder'
  | 'export-markdown'
  | 'export-word'
  | 'export-pdf'
  | 'print';

export interface FileMenuCommand {
  kind: FileMenuCommandKind;
}

/** 菜单 / 快捷键侧唯一的出口: 广播一个文件菜单意图。 */
export function requestFileMenuCommand(kind: FileMenuCommandKind): void {
  window.dispatchEvent(
    new CustomEvent<FileMenuCommand>(FILE_MENU_COMMAND_EVENT, { detail: { kind } }),
  );
}

/**
 * 共享二级菜单的点击。
 *
 * 这些菜单项不在动作注册表里 (渠道是运行时从系统问来的), 所以 AppMenuBridge
 * 认出 `file.share:` 前缀后直接转到这条通道, 而不是 dispatchAction。
 */
export function requestShareServiceCommand(serviceKey: string): void {
  window.dispatchEvent(
    new CustomEvent<{ serviceKey: string }>(SHARE_SERVICE_COMMAND_EVENT, {
      detail: { serviceKey },
    }),
  );
}
