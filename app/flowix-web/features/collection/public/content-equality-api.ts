/** 集合内容相等性判定：保存前判断「这次改动是不是只改了引用」，避免无谓写盘。 */
export { collectionValuesEqual, reuseCollectionValue } from '../content-equality';
