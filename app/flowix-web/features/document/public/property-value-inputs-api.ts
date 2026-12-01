/**
 * 属性「值输入控件」的公共入口。
 *
 * 刻意与 `property-display-api` 分开：那个入口包含图标表（`property-icons`，
 * 上千条 `new URL(...)` 资源引用）与图标选择面板。编辑器只需要日期/图片输入框，
 * 从 display 入口取会把整张图标表静态拉进编辑器首开包 —— 这条边是 2026-12
 * 性能审查里明确量过的回退点。
 *
 * `IconValueInput` 也放在这里而不是 display 入口：控件本体已经按需化（图标表
 * 走 `property-icon-lazy-api`），只有「在哪个入口导出它」这一层还牵着静态图。
 * 需要图标表本身（枚举、分类、默认包）的调用方仍然走 display 入口。
 */
export { DateValueInput } from '../components/note-properties/date-value-input';
export { IconValueInput } from '../properties/icon-value-input';
export { NotePropertyImageValue } from '../properties/image-value-input';
