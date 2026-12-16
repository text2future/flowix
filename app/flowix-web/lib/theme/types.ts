/**
 * 主题 id 联合类型。
 *
 * - 'system' 跟随系统外观，解析为 'light'（浅色）或 'dark'（深色）。
 * - 'light' 是默认浅色主题，'whale-blue' 是鲸蓝主题。
 * - 具体主题的颜色定义在 styles/theme/<id>.css。
 */
export type ThemeId = 'system' | 'whale-blue' | 'dark' | 'mist' | 'light' | 'everforest' | 'ayu-mirage' | 'rose-pine-dawn' | 'ember' | 'ulysses' | 'tokyo';

/** 'system' 被解析后落到具体主题 (永远不会是 'system')。 */
export type ResolvedThemeId = Exclude<ThemeId, 'system'>;
