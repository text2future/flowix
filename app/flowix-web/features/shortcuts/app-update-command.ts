/**
 * 「检查更新」菜单命令的通道。
 *
 * 和应用菜单里其它菜单项一样, 这里只广播「用户点了检查更新」; 真正的检查
 * 落在 shell 的 `useAppUpdateCommand` —— 更新状态与提示 UI 都长在 shell 里,
 * 而 `actions.ts` 位于启动图, 直接 import 会既把更新 UI 拖进首屏, 又让
 * shell <-> shortcuts 多出一条回边 (shell 已经 import shortcuts 的公共入口)。
 *
 * 与 `file-menu-command.ts` 同一套做法, 见那里的说明。
 */

export const APP_UPDATE_CHECK_EVENT = 'flowix:app-update-check';

/** 菜单 / 快捷键侧唯一的出口: 请求检查一次更新。 */
export function requestAppUpdateCheck(): void {
  window.dispatchEvent(new Event(APP_UPDATE_CHECK_EVENT));
}
