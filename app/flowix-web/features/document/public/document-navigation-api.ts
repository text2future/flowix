/**
 * 文档历史导航的公开入口。
 *
 * `shortcuts/actions.ts` 在启动图里，只需要 `navigateDocumentHistory` 这一条。
 * 从 `shell-api` 取会把整份标题栏 / 文档操作面一起拖进首屏 chunk，
 * 因此这里单独开一个窄入口，既守住跨 feature 边界，也不破坏启动预算。
 */
export { navigateDocumentHistory } from '../use-cases/document-navigation';
