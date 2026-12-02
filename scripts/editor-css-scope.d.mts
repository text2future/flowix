// 类型声明：脚本是 .mjs（要被 postcss.config.js / node 门禁直接 import），
// 而 TS 侧的样式测试也要复用它，于是补一份声明让 `tsc --noEmit` 能解析。
export declare const AGENT_SURFACE: string;
export declare const AGENT_GUARD_ARGS: string[];
export declare const AGENT_GUARD: string;
export declare function isEditorOwnedSelector(selector: string): boolean;
export declare function isScopedSheet(filename: string | undefined): boolean;
/** 给单个选择器加 Agent 边界守卫（幂等）。 */
export declare function guardSelector(selector: string): string;
/** 摘掉 Agent 边界守卫，保留同一个 `:not()` 里的其它参数。 */
export declare function stripGuard(selector: string): string;
/** 源码 → 交付样式。 */
export declare function applyEditorScope(css: string): string;
export declare function editorScopePlugin(): import('postcss').Plugin;
export declare function editorScopeEsbuildPlugin(): unknown;
