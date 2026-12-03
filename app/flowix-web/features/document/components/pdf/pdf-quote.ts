/**
 * 从 PDF 选中文本生成 wiki 链接 `[[路径#page=N]]`。粘回笔记后点击
 * 走 noteReference → openDocumentLocalLink → initialPage 的页级跳转链路。
 */

import { normalizePdfText } from './pdf-text';

export interface PdfQuoteInput {
  /** 选中的原文（当前不拼入链接，保留参数以备引用块形态）。 */
  text?: string;
  /** PDF 文件的绝对路径。 */
  filePath: string;
  /** 1 基页码。 */
  page: number;
}

/**
 * wiki 目标转义：`%#?[]|` 等字符按段百分号编码，与 wikiDocumentHref 对
 * 路径部分的处理一致。输入是纯文件系统路径 —— 字面 `#` 是文件名字符，
 * 必须编码，否则点击侧会把它当成锚点起点截断。
 *
 * 先解码「合法的 %XX 序列」避免二次编码；整体 decodeURIComponent 会在
 * 孤立 `%`（如「100%」）上抛 URIError，导致整段跳过转义。
 */
function escapeWikiSegment(segment: string): string {
  const decoded = segment.replace(/(?:%[0-9a-fA-F]{2})+/g, (sequence) => {
    try {
      return decodeURIComponent(sequence);
    } catch {
      return sequence;
    }
  });
  return decoded.replace(/[%#?[\]|]/g, (character) => encodeURIComponent(character));
}

function escapeWikiPath(path: string): string {
  return path.split('/').map(escapeWikiSegment).join('/');
}

/**
 * 生成可导航的 wiki 链接：`[[/path/to/report.pdf#page=3]]`。
 *
 * 用绝对路径 —— wiki 目标按「点击文档所在目录」解析相对路径，只有绝对路径
 * 能保证粘贴到笔记本任意位置的笔记里都能正确打开。路径先转义再拼
 * `#page=N` 锚点；点击侧 splitWikiTarget 会解码回原路径。
 */
export function buildPdfQuote({ filePath, page }: PdfQuoteInput): string {
  const safePage = Number.isFinite(page) && page >= 1 ? Math.round(page) : 1;
  return `[[${escapeWikiPath(filePath)}#page=${safePage}]]`;
}

/** 判断选中文本是否值得生成引用（去掉空白后是否有内容）。 */
export function hasQuotableText(text: string | null | undefined): boolean {
  return !!text && normalizePdfText(text).length > 0;
}
