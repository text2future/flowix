/**
 * PDF 阅读器的尺寸计算。
 *
 * 阅读器把页面画在 `overflow: auto` 的滚动容器里，只要渲染宽度比可用宽度多出
 * 哪怕 1px，容器就会多出一根横向滚动条。应用全局把 `::-webkit-scrollbar`
 * 改成了非 overlay 的原生滚动条（见 `styles/overlay-scrollbar.css`），这类滚动条
 * 常驻可见并占布局，于是"页面比容器宽 1px"会立刻被用户看成"整个窗口冒出一根
 * 滚动条"。所以这里的取值必须严格不越界：
 * - 缩放比向下取整到 0.001；
 * - 单页渲染前再按该页自身宽度钳一次（PDF 可以混排不同尺寸的页）。
 */

/** 页面左右留白（每边），与 CSS 中没有 padding 的滚动容器配合使用。 */
export const PDF_PAGE_PADDING = 32;

export const PDF_MIN_ZOOM = 0.25;
export const PDF_MAX_ZOOM = 6;

export function clampPdfZoom(value: number): number {
  return Math.min(PDF_MAX_ZOOM, Math.max(PDF_MIN_ZOOM, value));
}

/**
 * 「适合宽度」的缩放比。
 *
 * `containerWidth` 为 0（还没完成首次测量）时返回 `null`：调用方在拿到
 * `null` 期间不应该按 1.0 去渲染页面，否则窄列里会先按 100% 画出一张比容器宽的
 * 页面，横向滚动条一闪而过。
 *
 * 容器本身比左右留白还窄（极端窄列）时退回最小缩放比，而不是返回 `null`：
 * 那会把"未测量"和"测出来太小"混成同一种状态，页面永远画不出来。
 */
export function computeFitScale(containerWidth: number, pageWidth: number): number | null {
  if (!(containerWidth > 0) || !(pageWidth > 0)) return null;
  const available = containerWidth - PDF_PAGE_PADDING * 2;
  if (!(available > 0)) return PDF_MIN_ZOOM;
  // 向下取到 0.1%：保证 pageWidth * scale 不会因四舍五入越过 available。
  return clampPdfZoom(Math.floor((available / pageWidth) * 1000) / 1000);
}

/**
 * 单页实际使用的缩放比：适合宽度时不允许任何一页超过可用宽度
 * （首页决定基准比，混排的宽页按自身宽度收窄），手动缩放时原样返回。
 */
export function fitPageScale(
  baseScale: number,
  pageWidth: number,
  availableWidth: number,
): number {
  if (!(availableWidth > 0) || !(pageWidth > 0) || !(baseScale > 0)) return baseScale;
  if (pageWidth * baseScale <= availableWidth) return baseScale;
  return Math.max(0.01, availableWidth / pageWidth);
}

/** 可用内容宽度（滚动容器内宽减去左右留白）。 */
export function pdfAvailableWidth(containerWidth: number): number {
  return Math.max(0, containerWidth - PDF_PAGE_PADDING * 2);
}
