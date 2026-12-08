/**
 * 可操作通知的公开入口。
 *
 * 消费方只应该「挂一个宿主 + 增删自己那条通知」，因此这里只导出这三个符号。
 * store 里的 `dismiss*` / `runActionableNoticeAction` / `get*` / `subscribe*` 属于
 * 宿主自己的渲染逻辑，不对外 —— 需要新能力请先在本文件补一条显式导出。
 */
export { ActionableNoticeHost } from '../actionable-notice-host';
export { clearActionableNotice, upsertActionableNotice } from '../actionable-notice-store';
export type { ActionableNotice, ActionableNoticeAction } from '../actionable-notice-store';
