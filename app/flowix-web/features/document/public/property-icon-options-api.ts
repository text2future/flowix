// 用 alias 而不是相对路径：vitest 对 `@features/document/properties/property-icons`
// 配了替身（真模块会 eager 收集 1300+ 个 svg），相对路径不会被那条 alias 命中，
// 测试就会去加载整张真表。
export { getPropertyIconOption } from '@features/document/properties/property-icons';
