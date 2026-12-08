/**
 * 集合规则过滤的纯匹配契约。
 *
 * 表格与图墙都要判断「这一行是否满足视图过滤」，但谁都不该知道过滤表达式的
 * 嵌套形状。这里只给判定函数与不透明类型。
 */
export {
  matchesCollectionFilter,
  matchesDatasetFilter,
  collectionFilterUsesField,
  renameCollectionFilterField,
} from '../rule-filter';

export type {
  CollectionRuleFilter,
  CollectionRuleEntry,
  DatasetRuleFilter,
  DatasetFilter,
} from '../rule-filter';
