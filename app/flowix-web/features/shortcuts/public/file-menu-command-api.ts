/** 文件菜单命令通道的公共入口, 供 shell / memo 侧订阅。 */
export {
  FILE_MENU_COMMAND_EVENT,
  SHARE_SERVICE_ACTION_PREFIX,
  SHARE_SERVICE_ICON_PREFIX,
  SHARE_SERVICE_COMMAND_EVENT,
  requestFileMenuCommand,
  requestShareServiceCommand,
  type FileMenuCommand,
  type FileMenuCommandKind,
} from '../file-menu-command';
