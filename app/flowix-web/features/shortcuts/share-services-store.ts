/**
 * 当前文档可用的系统共享渠道 (AirDrop / 邮件 / 信息 …)。
 *
 * 为什么需要这一层: 渠道清单只能向系统问 (`NSSharingService` 按真实文件
 * 返回, 且会随用户装的服务变化), 而问的那一方必须持有「当前文档路径」——
 * 路径住在工作区, 菜单模型住在 shortcuts。让 shortcuts 反向去读工作区 store
 * 会把浏览列整条依赖拉进启动图, 所以方向反过来: 持有路径的一方 (shell 的
 * `use-file-menu-commands`) 写, 菜单模型读。
 *
 * 空数组是一个合法状态, 不是「还没加载」: 没有文档、或系统不返回任何渠道时,
 * 菜单里的「共享」退回普通入口 (由 picker 自己弹面板), 见 `menu-model.ts`。
 */
import { create } from 'zustand';

import type { ShareServiceOption } from '@platform/tauri/client';

/** 空渠道的稳定引用 —— 避免每次写入都产生新数组让菜单白重建一次。 */
export const NO_SHARE_SERVICES: ShareServiceOption[] = [];

interface ShareServicesState {
  /** 渠道清单对应的文档路径; null 表示当前没有可共享的文档。 */
  path: string | null;
  services: ShareServiceOption[];
}

const useShareServicesStore = create<ShareServicesState>(() => ({
  path: null,
  services: NO_SHARE_SERVICES,
}));

/** 菜单模型用的读口。引用稳定, 可直接进 effect 依赖。 */
export function useShareServices(): ShareServiceOption[] {
  return useShareServicesStore((state) => state.services);
}

/** 写入当前文档的渠道清单 (由 shell 在切换文档 / 拿到列表后调用)。 */
export function setShareServices(path: string | null, services: ShareServiceOption[]): void {
  const current = useShareServicesStore.getState();
  const next = services.length > 0 ? services : NO_SHARE_SERVICES;
  if (current.path === path && current.services === next) return;
  useShareServicesStore.setState({ path, services: next });
}
