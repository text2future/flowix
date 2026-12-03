import { Node } from '@tiptap/core';
import { pdfEmbedMarkdownSpec } from './markdown';
import { createPdfEmbedView, type PdfEmbedViewOptions } from './view';
import { serializePdfEmbed } from './resolve';

/** 静态 PDF 页面预览节点；点击后打开完整阅读器并跳到指定页。 */
export const PdfEmbed = Node.create<PdfEmbedViewOptions>({
  name: 'pdfEmbed',
  group: 'block',
  atom: true,
  draggable: true,
  addOptions() {
    return {};
  },
  addAttributes() {
    return {
      href: { default: '' },
      page: { default: 1 },
      height: { default: 320 },
    };
  },
  parseHTML() {
    return [{
      tag: 'div[data-pdf-embed]',
      getAttrs: element => {
        const node = element as HTMLElement;
        const href = node.getAttribute('data-href') ?? '';
        if (!/\.pdf$/i.test(href)) return false;
        const page = Number.parseInt(node.getAttribute('data-page') ?? '1', 10);
        const height = Number.parseInt(node.getAttribute('data-height') ?? '320', 10);
        return {
          href,
          page: Number.isFinite(page) && page >= 1 ? page : 1,
          height: Number.isFinite(height) && height > 0 ? height : 320,
        };
      },
    }];
  },
  renderHTML({ node }) {
    const href = String(node.attrs.href ?? '');
    return ['div', {
      'data-pdf-embed': '',
      'data-href': href,
      'data-page': String(node.attrs.page ?? 1),
      'data-height': String(node.attrs.height ?? 320),
      class: 'editor-pdf-embed',
      contenteditable: 'false',
    }, serializePdfEmbed(href, Number(node.attrs.page) || 1, Number(node.attrs.height) || 320)];
  },
  addNodeView() {
    return createPdfEmbedView(this.options);
  },
  ...pdfEmbedMarkdownSpec,
});
