/**
 * 主题的 React 绑定。
 *
 * 纯主题函数（`sanitizeTheme`、`THEME_OPTIONS`、`ThemeId` 等）住在 `@/lib/theme`，
 * 消费方直接 import 那里，不要再绕 `@features/theme` —— 这一层只为组合根挂
 * Provider 而存在。
 */
export { ThemeProvider } from '../provider';
