import { Node, type MarkdownToken } from '@tiptap/core';
import { Lexer, Tokenizer } from 'marked';
import { showFullscreenImagePreview } from '@/lib/image-fullscreen-preview';
import { resolveEditorImageSource, type EditorImageContext } from '../../editor-image-source';
import { createMediaMarginClickGuardPlugin } from '../media-margin-click-guard';
import { getCurrentAppLanguage } from '@features/preferences/public/runtime-api';
import { scanHead } from '../../markdown-tokenizer-source';

// Use CommonMark's HTML boundaries, including quoted > characters, rather than
// a second HTML grammar. This tokenizer is not registered with the editor lexer.
const htmlTokenizer = new Tokenizer();
new Lexer({ tokenizer: htmlTokenizer, gfm: true });
const MEDIA = /<(?:img|picture)\b/i;
const COMMENT = /^<!--[\s\S]*?-->/;
const FLOWIX_COMMENT_MARKER = /^<!--[ \t]*flowix:([a-z0-9-]+)(?=[ \t\r\n=]|-->|$)/i;
const FLOWIX_SEMANTIC_MARKERS = new Set([
  'component-block',
  'media',
  'media-library-reference',
  'table',
  'table-reference',
  'table-widths',
  'text',
  'video-embed',
]);
const HTML_COMMENT = /<!--[\s\S]*?-->/;

function isSemanticFlowixComment(source: string): boolean {
  const marker = FLOWIX_COMMENT_MARKER.exec(source)?.[1]?.toLowerCase();
  return marker !== undefined && FLOWIX_SEMANTIC_MARKERS.has(marker);
}

// 双击全屏查看预览图（共享组件 lib/image-fullscreen-preview）。本地图片走
// readImage 异步读盘，加载完成后 currentSrc 即 data URL；解析失败时无 src，直接忽略。
function openFullscreenImagePreview(event: MouseEvent, img: HTMLImageElement): void {
  event.preventDefault();
  event.stopPropagation();
  const source = img.currentSrc || img.src;
  if (!source) return;
  showFullscreenImagePreview({ source, alt: img.alt }, getCurrentAppLanguage());
}

interface PreservedHtmlStorage {
  refreshers: Set<() => void>;
  refreshSources: () => void;
}

declare module '@tiptap/core' {
  interface Storage {
    preservedHtmlBlock: PreservedHtmlStorage;
    preservedHtmlInline: PreservedHtmlStorage;
  }
}

interface PreservedHtmlOptions {
  getImageContext?: () => EditorImageContext | undefined;
}

function inlineHtml(src: string): string | undefined {
  if (src.startsWith('<!--') && !isSemanticFlowixComment(src)) {
    return COMMENT.exec(src)?.[0];
  }
  if (/^<picture\b/i.test(src)) {
    let depth = 0;
    for (let offset = 0; offset < src.length;) {
      const start = src.indexOf('<', offset);
      if (start < 0) break;
      const tag = htmlTokenizer.tag(src.slice(start));
      if (!tag) { offset = start + 1; continue; }
      if (/^<picture\b/i.test(tag.raw)) depth++;
      if (/^<\/picture\s*>/i.test(tag.raw) && --depth === 0) return src.slice(0, start + tag.raw.length);
      offset = start + tag.raw.length;
    }
    return undefined;
  }
  if (/^<img\b/i.test(src)) return htmlTokenizer.tag(src)?.raw;
  return undefined;
}

function createPreservedHtml(inline: boolean) {
  const name = inline ? 'preservedHtmlInline' : 'preservedHtmlBlock';
  return Node.create<PreservedHtmlOptions, PreservedHtmlStorage>({
    name,
    inline,
    group: inline ? 'inline' : 'block',
    atom: true,
    addOptions: () => ({}),
    addStorage: () => {
      const refreshers = new Set<() => void>();
      return { refreshers, refreshSources: () => refreshers.forEach(refresh => refresh()) };
    },
    addAttributes: () => ({ html: { default: '', rendered: false } }),
    addProseMirrorPlugins() {
      // 与图片附件一致：margin 空隙点击不做任何处理。
      return [createMediaMarginClickGuardPlugin()];
    },
    parseHTML: () => [{
      tag: `${inline ? 'span' : 'div'}[data-flowix-preserved-html]`,
      getAttrs: element => ({ html: element.getAttribute('data-flowix-preserved-html') ?? '' }),
    }],
    renderHTML: ({ node }) => [inline ? 'span' : 'div', { 'data-flowix-preserved-html': node.attrs.html }, 'HTML'],
    markdownTokenizer: {
      name,
      level: inline ? 'inline' : 'block',
      start(src) {
        // A block start hint inside a paragraph would split ordinary inline
        // images out of their paragraph. Let marked reach block HTML naturally.
        return inline
          ? scanHead(src).search(/<(?:img\b|picture\b|!--)/i)
          : -1;
      },
      tokenize(src) {
        if (!(inline ? src.startsWith('<') : /^ {0,3}</.test(src))) return undefined;
        if (inline) {
          const raw = inlineHtml(src);
          return raw ? { type: name, raw } : undefined;
        }
        // Flowix metadata has dedicated parsers and must keep its semantics.
        const source = src.trimStart();
        if (isSemanticFlowixComment(source)) return undefined;
        const token = htmlTokenizer.html(src);
        if (!token || (!MEDIA.test(token.raw) && !HTML_COMMENT.test(token.raw))) return undefined;
        return { type: name, raw: token.raw };
      },
    },
    parseMarkdown: (token: MarkdownToken) => ({ type: name, attrs: { html: (token.raw ?? '').replace(/[\r\n]+$/, '') } }),
    renderMarkdown: node => String(node.attrs?.html ?? ''),
    addNodeView() {
      return ({ node }) => {
        const dom = document.createElement(inline ? 'span' : 'div');
        dom.contentEditable = 'false';
        dom.className = 'editor-preserved-html';
        const html = String(node.attrs.html);
        const isCommentOnly = /^<!--[\s\S]*-->$/.test(html.trim());
        if (isCommentOnly) {
          dom.hidden = true;
          dom.style.display = 'none';
          dom.setAttribute('aria-hidden', 'true');
        } else {
          dom.title = html;
        }
        let generation = 0;
        let destroyed = false;
        const refresh = () => {
          const version = ++generation;
          dom.replaceChildren();
          if (isCommentOnly) return;
          // Parse inertly and create only image elements ourselves. Never insert
          // authored HTML, event handlers, source/srcset, or scripts into the view.
          const parsed = new DOMParser().parseFromString(String(node.attrs.html), 'text/html');
          const images = parsed.querySelectorAll('img[src]');
          if (!images.length) dom.textContent = String(node.attrs.html);
          const previewImages = new Map<Element, HTMLImageElement>();
          for (const original of images) {
            const img = document.createElement('img');
            img.alt = original.getAttribute('alt') ?? '';
            img.loading = 'lazy';
            img.style.maxWidth = '100%';
            // 与编辑器图片附件一致：双击全屏查看（共享组件）。
            img.style.cursor = 'zoom-in';
            img.addEventListener('dblclick', (event) => openFullscreenImagePreview(event, img));
            const width = original.getAttribute('width') ?? (original as HTMLElement).style.width;
            if (width && /^\d+(?:\.\d+)?(?:px|%)?$/.test(width)) img.style.width = /^\d+(?:\.\d+)?$/.test(width) ? `${width}px` : width;
            const align = original.getAttribute('align') ?? original.parentElement?.getAttribute('align');
            if (!inline && (align === 'center' || align === 'right')) {
              img.style.display = 'block';
              img.style.marginLeft = 'auto';
              img.style.marginRight = align === 'center' ? 'auto' : '0';
            }
            previewImages.set(original, img);
            const source = resolveEditorImageSource(original.getAttribute('src')!, this.options.getImageContext?.());
            if (source.kind === 'url') img.src = source.url;
            if (source.kind === 'local') {
              void source.readImage(source.path, source.scopePath).then(url => {
                if (!destroyed && version === generation && url) img.src = url;
              }).catch(() => { /* Keep the alt text when the file cannot be read. */ });
            }
          }
          if (images.length) {
            const appendPreview = (original: globalThis.Node, parent: HTMLElement) => {
              if (original.nodeType === globalThis.Node.TEXT_NODE) {
                parent.append(document.createTextNode(original.textContent ?? ''));
              } else if (original instanceof Element) {
                const image = previewImages.get(original);
                if (image) { parent.append(image); return; }
                if (['SCRIPT', 'STYLE', 'SOURCE'].includes(original.tagName)) return;
                const tag = original.tagName === 'BR' ? 'br'
                  : !inline && ['P', 'DIV'].includes(original.tagName) ? 'div' : 'span';
                const container = document.createElement(tag);
                parent.append(container);
                original.childNodes.forEach(child => appendPreview(child, container));
              }
            };
            parsed.body.childNodes.forEach(child => appendPreview(child, dom));
          }
        };
        this.storage.refreshers.add(refresh);
        refresh();
        return {
          dom,
          // Updating reconstructs the preview and invalidates outstanding reads.
          update: () => false,
          ignoreMutation: () => true,
          // 双击留给全屏预览（与编辑器图片附件一致），不让 ProseMirror 再处理。
          stopEvent: event => event.type === 'dblclick',
          destroy: () => { destroyed = true; this.storage.refreshers.delete(refresh); },
        };
      };
    },
  });
}

export const PreservedHtmlBlock = createPreservedHtml(false);
export const PreservedHtmlInline = createPreservedHtml(true);
