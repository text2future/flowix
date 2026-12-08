/**
 * 集合「本地变更」事件订阅。
 *
 * 与 content-events-api 的区别：那个是「文件内容被谁改了」，这个是「集合列表里
 * 某项路径/索引位变了」，导航层靠它更新列展示，不需要重新读文件。
 */
export { subscribeLocalCollectionChanges } from '../events';
export type { LocalCollectionChange } from '../events';
