/**
 * 文档颜色标签的统一色板。
 *
 * 颜色 id 本身是后端 `NoteColor` 的镜像（见 `@/types/note-item`）；这里额外提供
 * 渲染用的 CSS 变量映射。之所以单独成一个 `lib` 模块而不是留在 memo store：
 *
 *   - 色板是**纯数据**，不需要 store、不需要 IPC。编辑器属性行、标题栏色点、
 *     表格颜色字段都要用它，让它们为一个对象 import `features/memo/store` 会把
 *     memo 的整条 store 依赖（含持久化与副作用）拖进这些模块的依赖图。
 *   - `memo/store/note-store` 仍然 re-export 这两个符号，老的调用点不受影响。
 */

import type { NoteColor } from '@/types/note-item';

export { NOTE_COLORS } from '@/types/note-item';
export type { NoteColor };

/**
 * 7 色色板 → 返回 `var(--memo-color-<key>)`，由 css/theme/*.css 各主题文件
 * 定义实际 OKLCH 色值。这样：
 *   - 各主题能各自微调 L / C / hue，暗底提一档亮度、浅底降 chroma 让色块
 *     「嵌进」岩灰底。
 *   - 消费点（picker 按钮底色 / 列表小圆点）不需要感知主题 —— 读
 *     `style={{ backgroundColor: NOTE_COLOR_HEX[c] }}` 一致，浏览器在元素层面
 *     解析 var。
 *
 * 历史：此前是硬编码 hex（Tailwind 500 阶），L=62–80% 偏亮、chroma 中等，
 * 在暗底上不够「立得住」。改 OKLCH + 主题感知后，整体降 L 6–10%、提 chroma
 * 15–25%，跨主题色相识别稳定（hue 不动或偏移 ≤ 8°）。
 */
export const NOTE_COLOR_HEX: Record<NoteColor, string> = {
  red: 'var(--memo-color-red)',
  orange: 'var(--memo-color-orange)',
  yellow: 'var(--memo-color-yellow)',
  green: 'var(--memo-color-green)',
  cyan: 'var(--memo-color-cyan)',
  blue: 'var(--memo-color-blue)',
  gray: 'var(--memo-color-gray)',
};
