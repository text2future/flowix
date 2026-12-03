/**
 * PDF 文本层的纯文本口径：搜索、命中计数和高亮都读同一份规范化文本，
 * 避免「页内搜到了但高亮不上」这类两套规则导致的偏差。
 */

export interface PdfTextItemLike {
  str: string;
  hasEOL?: boolean;
}

export interface PdfTextMatch {
  /** 规范化文本里的字符偏移。 */
  offset: number;
  /** 命中前后的一小段上下文，用于搜索结果提示。 */
  snippet: string;
}

const SNIPPET_CONTEXT = 24;

/** 把 `getTextContent()` 的 item 还原成一段可搜索文本。 */
export function buildPdfPageText(items: readonly PdfTextItemLike[]): string {
  const parts: string[] = [];
  for (const item of items) {
    if (!item.str) {
      if (item.hasEOL) parts.push('\n');
      continue;
    }
    parts.push(item.str);
    if (item.hasEOL) parts.push('\n');
  }
  return normalizePdfText(parts.join(' '));
}

/** 折叠空白：PDF 的逐行 item 会带来大量换行，搜索按连续文本处理。 */
export function normalizePdfText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

export function snippetAround(text: string, offset: number, length: number): string {
  const start = Math.max(0, offset - SNIPPET_CONTEXT);
  const end = Math.min(text.length, offset + length + SNIPPET_CONTEXT);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < text.length ? '…' : '';
  return `${prefix}${text.slice(start, end)}${suffix}`;
}

/**
 * 大小写不敏感的逐页匹配。命中区间不重叠，`limit` 防止超长文档把主线程拖死。
 */
export function findPdfTextMatches(text: string, query: string, limit = 200): PdfTextMatch[] {
  const needle = normalizePdfText(query).toLowerCase();
  if (!needle) return [];
  const haystack = text.toLowerCase();
  const matches: PdfTextMatch[] = [];
  let from = 0;
  while (matches.length < limit) {
    const index = haystack.indexOf(needle, from);
    if (index === -1) break;
    matches.push({ offset: index, snippet: snippetAround(text, index, needle.length) });
    from = index + needle.length;
  }
  return matches;
}
