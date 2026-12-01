/**
 * 属性键规则：大小写/空白归一、展示名生成稳定键、系统键判定。
 *
 * 只依赖 `lib`，不碰 store 与文档读写，因此谁都能静态引用它。
 */
export {
  canonicalizePropertyKey,
  generatePropertyKey,
  isSystemPropertyKey,
  SYSTEM_PROPERTY_KEYS,
} from '../property-key';
