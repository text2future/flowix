import type { ThemeId } from './types';

/**
 * 合法主题白名单 — 单一真源。
 *
 * 前端运行时使用这份数组；新增主题还需同步首屏脚本、原生窗口、
 * 快捷键和设置面板等入口。详见 styles/theme/README.md。
 */
export const THEME_IDS = ['system', 'whale-blue', 'dark', 'mist', 'light', 'everforest', 'ayu-mirage', 'rose-pine-dawn', 'ember', 'ulysses', 'tokyo'] as const satisfies readonly ThemeId[];

/** Themes that require an active Flowix Cloud storage membership. */
export const MEMBER_THEME_IDS = ['mist', 'everforest', 'rose-pine-dawn', 'ayu-mirage', 'ulysses', 'tokyo'] as const satisfies readonly ThemeId[];
const MEMBER_THEME_ID_SET: ReadonlySet<ThemeId> = new Set(MEMBER_THEME_IDS);

export function isMemberTheme(theme: ThemeId): boolean {
  return MEMBER_THEME_ID_SET.has(theme);
}

/** 启动 / 数据缺失 / 非法值时的兜底主题。 */
export const DEFAULT_THEME_ID: ThemeId = 'light';
