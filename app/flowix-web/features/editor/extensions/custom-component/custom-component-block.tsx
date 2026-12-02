import { Node, mergeAttributes } from '@tiptap/core';
import type { NodeViewRendererProps } from '@tiptap/core';
import type { JSONContent, MarkdownToken } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { boundedIndexOf } from '@features/editor/markdown-tokenizer-source';
import {
  componentAutoHeightDocument,
  componentPreviewDocument,
  decodeComponentPayload,
  encodeComponentPayload,
  getComponentPreviewHeight,
  normalizeCustomComponent,
  COMPONENT_HEIGHT_MESSAGE,
  type CustomComponent,
} from './custom-component-format';

/**
 * 预览 iframe 恒定的沙箱属性。
 *
 * 以前自适应高度靠 `allow-same-origin` + 父窗口读 `contentDocument` 量高，于是
 * sandbox 的值取决于「作者有没有写 data-flowix-preview-height」——同一份组件
 * 数据会因为一个可选属性换掉安全边界。现在高度由文档自己 postMessage 上报，
 * 父窗口不碰子文档，sandbox 不再随数据变化。
 *
 * 不加 `allow-same-origin`：不透明源下页面读不到 cookie / storage / Tauri 命令，
 * 与 EMBEDDED-HTML-API.md 描述的嵌入约定一致。
 */
const PREVIEW_SANDBOX = 'allow-scripts';

/**
 * 从 postMessage 事件里取出可信的高度。来源不是这条 iframe 自己就一律忽略，
 * 消息类型、数值有限性也在这里一并挡掉，避免把任意数字写进 style。
 */
export function readComponentHeightMessage(
  event: Pick<MessageEvent, 'source' | 'data'>,
  sourceWindow: Window | null,
): number | null {
  if (!sourceWindow || event.source !== sourceWindow) return null;
  const payload = event.data as { type?: unknown; height?: unknown } | null;
  if (!payload || payload.type !== COMPONENT_HEIGHT_MESSAGE) return null;
  const measured = Number(payload.height);
  if (!Number.isFinite(measured)) return null;
  return Math.max(1, Math.min(4096, Math.ceil(measured)));
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    customComponentBlock: {
      insertCustomComponent: (component: CustomComponent) => ReturnType;
    };
  }
}

function createCustomComponentNodeView({ node: initialNode }: NodeViewRendererProps) {
  let currentNode = initialNode;
  const dom = document.createElement('div');
  dom.className = 'custom-component-block';
  dom.contentEditable = 'false';

  const preview = document.createElement('iframe');
  preview.className = 'custom-component-block__preview';
  preview.setAttribute('sandbox', PREVIEW_SANDBOX);
  preview.setAttribute('scrolling', 'no');
  preview.tabIndex = -1;
  preview.loading = 'lazy';
  preview.referrerPolicy = 'no-referrer';

  // 自适应高度的唯一来源：文档自己上报的内容高度。校验 source 是必须的，
  // 否则同页任何 iframe（或嵌入内容里的任意 frame）都能往这里塞一个高度。
  let revealTimer: number | null = null;
  // 只有「没有高度提示」的预览才接受上报。否则换内容时，上一个文档排队中的
  // 测量会晚一步到达，把新预览的定高改成一个只含内边距的数字。
  let autoHeight = false;
  const reveal = () => {
    if (revealTimer !== null) { clearTimeout(revealTimer); revealTimer = null; }
    preview.style.opacity = '';
  };
  const onMessage = (event: MessageEvent) => {
    if (!autoHeight) return;
    const measured = readComponentHeightMessage(event, preview.contentWindow);
    if (measured === null) return;
    const nextHeight = `${measured}px`;
    if (preview.style.height !== nextHeight) preview.style.height = nextHeight;
    reveal();
  };
  window.addEventListener('message', onMessage);

  const render = () => {
    const component = normalizeCustomComponent(currentNode.attrs);
    dom.classList.toggle('custom-component-block--invalid', !component);
    if (!component) {
      dom.removeAttribute('data-custom-component-id');
      dom.removeAttribute('data-custom-component-version');
      dom.textContent = '组件数据无法读取';
      return;
    }

    dom.dataset.customComponentId = component.id;
    dom.dataset.customComponentVersion = String(component.version);
    preview.title = component.name;
    const height = getComponentPreviewHeight(component.html);
    autoHeight = height === null;
    // 未上报前占位并淡出，避免把 256px 的兜底高度画成一次跳动。
    // 用 opacity 而不是 visibility：隐藏的 iframe 里 Chrome 不给内容排版，
    // 于是文档量到的宽度/高度全是 0，上报一个只有内边距的高度回来。
    preview.style.height = `${height ?? 256}px`;
    preview.style.opacity = height === null ? '0' : '';
    preview.setAttribute('scrolling', height === null ? 'auto' : 'no');
    // 只在第一次挂载时插入。反复 replaceChildren(同一个 iframe) 会先摘除再插入，
    // 等于给它换一次浏览上下文，紧接其后的 srcdoc 赋值会落在被取消的那次导航上。
    if (preview.parentNode !== dom) dom.replaceChildren(preview);
    const nextDocument = height === null ? componentAutoHeightDocument(component.html) : componentPreviewDocument(component.html);
    if (preview.srcdoc !== nextDocument) preview.srcdoc = nextDocument;
    // 兜底：脚本被拦或量不出高度时，至少要在 1.2s 后把兜底高度露出来，
    // 否则这一块会永远空白。
    if (height === null) {
      if (revealTimer !== null) clearTimeout(revealTimer);
      revealTimer = window.setTimeout(() => { revealTimer = null; preview.style.opacity = ''; }, 1200);
    }
  };

  render();

  return {
    dom,
    update(updatedNode: typeof initialNode) {
      if (updatedNode.type !== initialNode.type) return false;
      if (currentNode.eq(updatedNode)) return true;
      currentNode = updatedNode;
      render();
      return true;
    },
    selectNode() {
      dom.classList.add('is-selected');
    },
    deselectNode() {
      dom.classList.remove('is-selected');
    },
    ignoreMutation() {
      return true;
    },
    destroy() {
      window.removeEventListener('message', onMessage);
      if (revealTimer !== null) clearTimeout(revealTimer);
    },
  };
}

const COMPONENT_MARKER = '<!-- flowix:component-block v1 ';
const COMPONENT_RE = /^<!--[ \t]*flowix:component-block[ \t]+v1[ \t]+([A-Za-z0-9+/=]+)[ \t]*-->[ \t]*(?:\r?\n|$)/;
const COMPONENT_HTML_MARKER = '<flowix-component-block';
const COMPONENT_HTML_CLOSE = '</flowix-component-block>';
const COMPONENT_HTML_OPEN_RE = /^<flowix-component-block\b([^>]*)>/i;

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function decodeHtmlAttribute(value: string): string {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|quot|apos|lt|gt);/gi, (entity, code: string) => {
    if (code[0] === '#') {
      const point = code[1]?.toLowerCase() === 'x'
        ? Number.parseInt(code.slice(2), 16)
        : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(point) && point >= 0 && point <= 0x10ffff
        ? String.fromCodePoint(point)
        : entity;
    }
    return ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>' })[code.toLowerCase()] ?? entity;
  });
}

function readHtmlAttribute(source: string, name: string): string | undefined {
  const matcher = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = matcher.exec(source);
  const value = match?.[1] ?? match?.[2] ?? match?.[3];
  return value === undefined ? undefined : decodeHtmlAttribute(value);
}

export const CustomComponentBlock = Node.create({
  name: 'customComponentBlock',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes() {
    return {
      id: { default: '', rendered: false },
      name: { default: '', rendered: false },
      version: { default: 1, rendered: false },
      html: { default: '', rendered: false },
    };
  },

  parseHTML() {
    return [{
      tag: 'flowix-component-block',
      getAttrs: (element) => {
        const wrapper = element as HTMLElement;
        const component = normalizeCustomComponent({
          id: wrapper.getAttribute('data-flowix-component-id'),
          name: wrapper.getAttribute('data-flowix-component-name'),
          version: Number(wrapper.getAttribute('data-flowix-component-version')),
          html: wrapper.innerHTML,
        });
        return component ? { ...component } : false;
      },
    }, {
      tag: 'div[data-flowix-component-block]',
      getAttrs: (element) => {
        const payload = (element as HTMLElement).getAttribute('data-flowix-component-block');
        const component = payload ? decodeComponentPayload(payload) : null;
        return component ? { ...component } : false;
      },
    }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const component = normalizeCustomComponent(node.attrs);
    const payload = component ? encodeComponentPayload(component) : '';
    return ['div', mergeAttributes(HTMLAttributes, {
      'data-flowix-component-block': payload,
      'data-flowix-component-id': component?.id ?? '',
    }), 'HTML 组件'];
  },

  addCommands() {
    return {
      insertCustomComponent: (component: CustomComponent) => ({ state, dispatch }) => {
        const normalized = normalizeCustomComponent(component);
        const nodeType = state.schema.nodes[this.name];
        const paragraph = state.schema.nodes.paragraph;
        if (!normalized || !nodeType || !paragraph) return false;
        if (!dispatch) return true;
        const { selection } = state;
        if (!selection.empty || !selection.$from.parent.isTextblock) return false;

        const { $from } = selection;
        const node = nodeType.create(normalized);
        const blockFrom = $from.before($from.depth);
        const blockTo = $from.after($from.depth);
        let transaction = state.tr;
        let insertAt = blockFrom;

        if ($from.parent.content.size === 0) {
          transaction = transaction.replaceWith(blockFrom, blockTo, [node, paragraph.create()]);
        } else if ($from.parentOffset === 0) {
          transaction = transaction.insert(blockFrom, [node, paragraph.create()]);
        } else if ($from.parentOffset === $from.parent.content.size) {
          insertAt = blockTo;
          transaction = transaction.insert(blockTo, [node, paragraph.create()]);
        } else {
          return false;
        }

        const selectionPosition = insertAt + node.nodeSize + 1;
        transaction = transaction.setSelection(TextSelection.create(transaction.doc, selectionPosition));
        dispatch(transaction.scrollIntoView());
        return true;
      },
    };
  },

  addNodeView() {
    // This editor mounts Tiptap directly instead of using React's EditorContent.
    // ReactNodeViewRenderer requires EditorContent's contentComponent, so it
    // silently falls back to renderHTML and shows only its static placeholder.
    return createCustomComponentNodeView;
  },

  markdownTokenizer: {
    name: 'customComponentBlock',
    level: 'block' as const,
    start(src: string) {
      const legacyIndex = boundedIndexOf(src, COMPONENT_MARKER);
      const htmlIndex = boundedIndexOf(src, COMPONENT_HTML_MARKER);
      if (legacyIndex < 0) return htmlIndex;
      if (htmlIndex < 0) return legacyIndex;
      return Math.min(legacyIndex, htmlIndex);
    },
    tokenize(src: string) {
      const legacyMatch = COMPONENT_RE.exec(src);
      if (legacyMatch) {
        const component = decodeComponentPayload(legacyMatch[1]);
        return component ? { type: 'customComponentBlock', raw: legacyMatch[0], component } : undefined;
      }

      const opening = COMPONENT_HTML_OPEN_RE.exec(src);
      if (!opening) return undefined;
      const closingTag = /<\/flowix-component-block>/ig;
      closingTag.lastIndex = opening[0].length;
      const closing = closingTag.exec(src);
      if (!closing) return undefined;
      const closingStart = closing.index;
      const closeEnd = closingStart + closing[0].length;
      const html = src.slice(opening[0].length, closingStart).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
      const component = normalizeCustomComponent({
        id: readHtmlAttribute(opening[1], 'data-flowix-component-id'),
        name: readHtmlAttribute(opening[1], 'data-flowix-component-name'),
        version: Number(readHtmlAttribute(opening[1], 'data-flowix-component-version')),
        html,
      });
      return component
        ? { type: 'customComponentBlock', raw: src.slice(0, closeEnd), component }
        : undefined;
    },
  },

  parseMarkdown(token: MarkdownToken) {
    const component = normalizeCustomComponent((token as MarkdownToken & { component?: unknown }).component);
    return component
      ? { type: 'customComponentBlock', attrs: component }
      : { type: 'paragraph', content: [{ type: 'text', text: token.raw ?? '' }] };
  },

  renderMarkdown(node: JSONContent) {
    const component = normalizeCustomComponent(node.attrs);
    if (!component) return '';
    return [
      `<flowix-component-block data-flowix-component-id="${escapeHtmlAttribute(component.id)}" data-flowix-component-name="${escapeHtmlAttribute(component.name)}" data-flowix-component-version="${component.version}">`,
      component.html.trim(),
      COMPONENT_HTML_CLOSE,
    ].join('\n');
  },
});
