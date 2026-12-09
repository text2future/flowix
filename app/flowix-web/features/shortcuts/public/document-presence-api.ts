/**
 * 文档存在性的公共入口。
 *
 * 写方是 shell (它持有主栏文档路径), 读方是 `AppMenuBridge`。两边都不直接
 * 碰那个 zustand store。
 */
export { setDocumentPresent } from '../document-presence-store';
