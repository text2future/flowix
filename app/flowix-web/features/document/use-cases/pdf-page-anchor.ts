/**
 * PDF 页级锚点解析。笔记里的 `file.pdf#page=3` 会把 `page=3` 作为 anchor
 * 传到打开链路；这里把它解析成 1 基页码，供 PDF 阅读器打开后跳转。
 *
 * 只接受明确的 `page=` 前缀，避免把普通 Markdown 标题（如 `#page=介绍`）
 * 误判成页码。`page=0`、非法数字、超大页码都视为无页码。
 */

const MAX_PDF_PAGE = 100_000;

/** 从链接 anchor 中解析 PDF 页码；不是页码锚点时返回 null。 */
export function parsePdfPageAnchor(anchor: string | null | undefined): number | null {
  if (!anchor) return null;
  const raw = anchor.trim();
  // 兼容 `page=3`、`page=3&height=400`，允许前面带 #。
  const match = /^#?page\s*=\s*(\d+)(?:\b|&|$)/i.exec(raw);
  if (!match) return null;
  const page = Number.parseInt(match[1], 10);
  if (!Number.isFinite(page) || page < 1 || page > MAX_PDF_PAGE) return null;
  return page;
}

/** 判断 anchor 是否是 PDF 页码锚点（含无效页码），用于抑制 heading 跳转。 */
export function isPdfPageAnchor(anchor: string | null | undefined): boolean {
  if (!anchor) return false;
  return /^#?page\s*=/i.test(anchor.trim());
}
