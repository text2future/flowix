import { Extension, type JSONContent, type MarkdownToken } from '@tiptap/core';
import { boundedIndexOf } from '@features/editor/markdown-tokenizer-source';
import { matchPdfEmbedAtStart, parsePdfEmbedTarget, serializePdfEmbed } from './resolve';

/**
 * `![[file.pdf#page=N&height=H]]` 的 Markdown tokenizer。
 * priority 高于 noteReference(1000)，确保 PDF 嵌入不被当成普通 wiki 链接。
 * 非 PDF 目标的 `![[...]]` 不会被这里吞掉（tokenize 返回 undefined），
 * noteReference 仍按老逻辑解析 `[[...]]`。
 */
export const pdfEmbedMarkdownSpec = {
  markdownTokenizer: {
    name: 'pdfEmbed',
    level: 'block' as const,
    start: (src: string) => boundedIndexOf(src, '![['),
    tokenize(src: string) {
      const match = matchPdfEmbedAtStart(src);
      if (!match) return undefined;
      const target = parsePdfEmbedTarget(match.target);
      if (!target) return undefined;
      return { type: 'pdfEmbed', raw: match.raw, text: match.target };
    },
  },
  parseMarkdown(token: MarkdownToken) {
    const target = parsePdfEmbedTarget(String(token.text ?? ''));
    if (!target) return { type: 'paragraph', content: [{ type: 'text', text: token.raw ?? '' }] };
    return {
      type: 'pdfEmbed',
      attrs: { href: target.href, page: target.page, height: target.height },
    };
  },
  renderMarkdown(node: JSONContent) {
    const href = String(node.attrs?.href ?? '');
    if (!href) return '';
    return serializePdfEmbed(href, Number(node.attrs?.page) || 1, Number(node.attrs?.height) || 320);
  },
};

export const PdfEmbedMarkdownExtension = Extension.create({
  name: 'pdfEmbed',
  priority: 1100,
  ...pdfEmbedMarkdownSpec,
});
