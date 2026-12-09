/**
 * 共享渠道清单的公共入口。
 *
 * 写方是 shell (它持有当前文档路径), 读方是 `AppMenuBridge`。两边都不该
 * 直接碰那个 zustand store, 所以从这里只暴露一个 setter 和一对常量。
 */
export { NO_SHARE_SERVICES, setShareServices } from '../share-services-store';
