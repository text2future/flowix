import { Node, mergeAttributes } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { EditorImageContext } from '@features/editor/editor-image-source';
import { markdownAssetHref } from '@/lib/asset-markdown';
import { sanitizeLinkHref } from '@/lib/safe-link';
import { insertedContentHasNodeType } from '../../shared/inserted-content';
import { fileAttachmentMarkdownSpec, renderFileAttachmentMarkdown } from '../markdown/file-markdown';

/** Historical file nodes become editable links while preserving their destination. */
function normalizeFileAttachments(state: EditorState): Transaction | null {
    const link = state.schema.marks.link;
    if (!link) return null;
    const replacements: Array<{ pos: number; size: number; name: string; href: string }> = [];
    state.doc.descendants((node, pos) => {
        if (node.type.name !== 'fileAttachment') return;
        const href = sanitizeLinkHref(markdownAssetHref(node.attrs.url, node.attrs.storageMode, node.attrs.storageKey));
        const name = String(node.attrs.name || node.attrs.fileName || 'attachment');
        if (href) replacements.push({ pos, size: node.nodeSize, name, href });
    });
    if (!replacements.length) return null;
    const tr = state.tr;
    for (const item of replacements.reverse()) {
        tr.replaceWith(item.pos, item.pos + item.size, state.schema.text(item.name, [link.create({ href: item.href })]));
    }
    return tr.setMeta('addToHistory', false);
}

/** Retained solely to read legacy Markdown and HTML attachment nodes. */
export const FileAttachment = Node.create<{ getImageContext?: () => EditorImageContext | undefined }>({
    name: 'fileAttachment',
    addOptions() { return { getImageContext: undefined }; },
    group: 'inline', inline: true, atom: true, selectable: true,
    addAttributes() {
        return {
            url: { default: null }, name: { default: null }, fileName: { default: null },
            mimeType: { default: null }, size: { default: 0 },
            storageMode: { default: null }, storageKey: { default: null },
        };
    },
    parseHTML() {
        return [{ tag: 'span[data-file-attachment]', getAttrs: (element: HTMLElement) => ({
            url: element.getAttribute('data-url'), name: element.getAttribute('data-name'),
            fileName: element.getAttribute('data-file-name'), mimeType: element.getAttribute('data-mime'),
            size: Number(element.getAttribute('data-size') || 0),
            storageMode: element.getAttribute('data-storage-mode'), storageKey: element.getAttribute('data-storage-key'),
        }) }];
    },
    renderHTML({ HTMLAttributes }) {
        const { url, name, fileName, storageMode, storageKey } = HTMLAttributes;
        const href = sanitizeLinkHref(markdownAssetHref(url, storageMode, storageKey));
        return ['a', mergeAttributes(href ? { href } : {}), name || fileName || 'attachment'];
    },
    onCreate() {
        const tr = normalizeFileAttachments(this.editor.state);
        if (tr) this.editor.view.dispatch(tr);
    },
    addProseMirrorPlugins() {
        return [new Plugin({
            // 旧版附件节点只可能由「整篇替换 (装载/外部写入)」「粘贴」「拖放」进入文档;
            // 其余事务不可能凭空造出一个。先看本事务插入的内容里有没有 fileAttachment,
            // 没有就直接返回 —— 省掉每次按键一次全文档遍历。
            appendTransaction: (transactions, _oldState, state) => {
                const inserted = transactions.some(transaction =>
                    transaction.docChanged
                    && insertedContentHasNodeType(transaction, ['fileAttachment']));
                return inserted ? normalizeFileAttachments(state) : null;
            },
        })];
    },
    ...fileAttachmentMarkdownSpec,
    renderMarkdown: renderFileAttachmentMarkdown,
});
