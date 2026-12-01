/**
 * Frontmatter 属性区的渲染与编辑入口。
 *
 * 这一层为什么属于 `document` 而不是 `editor`：属性行是**文档属性模型**的视图，
 * 与表格字段、集合筛选读的是同一套 preset / 类型推断 / 值格式规则；它只是恰好
 * 被摆在编辑器顶部。放在编辑器里会让「改属性类型」这类纯文档规则跟着 ProseMirror
 * 的依赖一起走，也让 `editor` 单模块涨到 4000 行。
 *
 * 这里导出的都是原生 DOM 渲染函数与一个 React 岛（属性值编辑器），**不含**
 * ProseMirror 依赖；NodeView 只负责定位、事件与生命周期。
 */
export { renderFrontmatterPropertyValue } from '../properties/frontmatter/property-value';
export {
  FrontmatterPropertyEditor,
  getPropertyEditKind,
  getPropertyEditValue,
  resolveRuntimePropertyPreset,
  type ActivePropertyEdit,
} from '../properties/frontmatter/property-editor';
export { describeFrontmatterPropertyError } from '../properties/frontmatter/property-error';
export { createPropertyItemMenu } from '../properties/frontmatter/property-menu';
export {
  resolvePropertyTargetId,
  type PropertyTargetIdSource,
} from '../properties/frontmatter/target-id';
