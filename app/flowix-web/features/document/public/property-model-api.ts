/**
 * 属性模型：**值层**（怎么读写 / 格式化一个属性值）与**预设层**（有哪些内置预设、
 * 键怎么显示、类型怎么推断）的公共入口。
 *
 * 这两个文件原本是 `property-values-api` 与 `property-presets-api` 两份：一个负责
 * 「这个值怎么变成 YAML / 怎么从 YAML 读回来」，一个负责「`key` 对应哪个预设、
 * 显示什么名字」。分开的时候，frontmatter 编辑器、表格列定义、笔记属性面板每个
 * 调用点都要同时 import 两个入口 —— 因为它们读的本来就是同一份模型（`preset` +
 * type inference + value format），拆开只让调用方多跳一次，没有换来任何边界收益。
 *
 * 三条**不能合**的邻居分别入口（图标族），理由写在各自的头注释里：
 *   - `property-icon-lazy-api`：按需入口，合并会把图标表钉回静态闭包；
 *   - `property-icon-options-api`：图标表的直接查询，只该被动态 import；
 *   - `property-display-api`：图标表 + 面板的重入口。
 * 判断标准很简单：**入口里有没有那张 500KB 的表**。有就不合。
 *
 * `PropertyPresetMenu`（预设选择弹层）**不**在这里，见 `property-preset-menu-api`：
 * 并进来会让启动图多 16KB（模型入口有启动期消费者，弹层就跟着进了 index chunk）。
 */
export { PROPERTY_URL_RE, PROPERTY_DATE_RE, resolvePropertyType } from '../properties/property-type';
export { PROPERTY_TYPES_KEY, readPropertyTypes } from '../properties/property-type-metadata';
export {
  formatFrontmatterPropertyValue,
  isFrontmatterPropertyFlowSequence,
  normalizeTagInput,
  toFrontmatterPropertyInput,
} from '../properties/frontmatter-model';
export {
  BUILTIN_PRESETS,
  getAllPresets,
  moveNameAndDescriptionPresetsToEnd,
  PROPERTY_KINDS,
  resolvePropertyDisplayName,
  resolvePropertyPreset,
} from '../properties/presets';

export type { PropertyDisplayKind, ResolvedPropertyType } from '../properties/property-type';
export type { PropertyKind, PropertyPreset } from '../properties/presets';
