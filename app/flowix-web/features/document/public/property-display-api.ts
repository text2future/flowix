/**
 * 图标表与图标面板的「重入口」—— 这个文件本身就意味着图标表（`property-icons`，
 * 1400 余条 `new URL(...)`）会随引用者一起进 chunk，所以它只该出现在**按需**
 * 路径上：动态 `import()`，或已经确定要展示整张表的模块。
 *
 * 想渲染一个图标值（标题栏、筛选条件、单元格）不要走这里：用
 * `property-icon-lazy-api` 的 `usePropertyIconSrc` / `LazyPropertyIcon`，
 * 想用输入控件用 `property-value-inputs-api` 的 `IconValueInput`。
 * `IconValueInput` 曾在这里导出，导致筛选菜单为了一个输入框把整张表静态拉进
 * 集合 chunk；移走是 2026-12-01 那批的收尾。
 */
export type {
  PropertyIconCategory,
  PropertyIconCategoryId,
  PropertyIconOption,
  PropertyIconPack,
  PropertyIconPackId,
} from '@features/document/properties/property-icons';
export {
  getDefaultPropertyIconCategory,
  getDefaultPropertyIconPack,
  getPropertyIconCategoryOptions,
  getPropertyIconOption,
  PROPERTY_ICON_CATEGORY_IDS,
  PROPERTY_ICON_MOCHI_CATEGORY_IDS,
  PROPERTY_ICON_OPTIONS,
  PROPERTY_ICON_PACK_IDS,
  PROPERTY_ICON_PACKS,
} from '@features/document/properties/property-icons';
export { PropertyIconPickerPanel } from '@features/document/properties/icon-picker-panel';
