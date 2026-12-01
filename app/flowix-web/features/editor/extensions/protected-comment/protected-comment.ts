import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode, Slice } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { insertedContentHasNodeType } from '../shared/inserted-content';

/** Explicitly reserved for replacing the entire document from an external source. */
export const REPLACE_PROTECTED_COMMENTS_META = 'flowix:replace-protected-comments';
const BEGIN = 'FLOWIX_MANAGED_INSTRUCTIONS_BEGIN';
const END = 'FLOWIX_MANAGED_INSTRUCTIONS_END';

/**
 * filterTransaction 校验通过后把「已确认的注释表」放到事务上，apply 直接复用，
 * 免得有受保护注释的文档每个按键扫两遍 (filter 一遍 + apply 一遍)。
 */
const VERIFIED_COMMENTS_META = 'flowix:verified-protected-comments';

interface LocatedComment {
  node: ProseMirrorNode;
  pos: number;
}

function isProtectedComment(node: ProseMirrorNode): boolean {
  if (node.type.name !== 'preservedHtmlBlock' && node.type.name !== 'preservedHtmlInline') return false;
  const html = String(node.attrs.html ?? '').trim();
  const lines = html.split(/\r?\n/).map(line => line.trim());
  return lines[0] === '<!--' && lines[1] === BEGIN
    && lines[lines.length - 2] === END && lines[lines.length - 1] === '-->'
    && !lines.slice(1, -1).some(line => line.includes('-->'));
}

function protectedComments(doc: ProseMirrorNode): LocatedComment[] {
  const found: LocatedComment[] = [];
  doc.descendants((node, pos) => {
    if (isProtectedComment(node)) found.push({ node, pos });
  });
  return found;
}

/**
 * 文档里没有受保护注释时，正常编辑不可能凭空造出来；唯一的口子是粘贴/拖放带进来
 * 一段 preservedHtml。这里只看本事务插入的内容 (成本与插入量成正比, 与文档大小无关),
 * 命中才需要重扫。
 */
function insertionMayAddProtectedComment(tr: Transaction): boolean {
  return insertedContentHasNodeType(tr, ['preservedHtmlBlock', 'preservedHtmlInline']);
}

/** Delete selected editable ranges from right to left, retaining hidden atoms. */
function deleteAroundComments(view: EditorView, text?: string, slice?: Slice): boolean {
  const { state } = view;
  const { from, to } = state.selection;
  const comments = commentsOf(state).filter(({ node, pos }) => pos < to && pos + node.nodeSize > from);
  if (!comments.length) return false;
  const tr = state.tr;
  let end = to;
  for (const { node, pos } of comments.reverse()) {
    const after = Math.min(to, pos + node.nodeSize);
    if (end > after) tr.delete(after, end);
    end = Math.max(from, pos);
  }
  if (end > from) tr.delete(from, end);
  if (text || slice) {
    const position = Math.min(tr.mapping.map(from, -1), tr.doc.content.size);
    const $position = tr.doc.resolve(position);
    const selection = Selection.findFrom($position, 1, true) ?? Selection.findFrom($position, -1, true);
    if (selection instanceof TextSelection) {
      tr.setSelection(selection);
      if (text) tr.insertText(text);
      else if (slice) tr.replaceSelection(slice);
    } else {
      const paragraph = state.schema.nodes.paragraph;
      if (!paragraph) return false;
      if (text) tr.insert(position, paragraph.create(null, state.schema.text(text)));
      else if (slice) tr.replaceRange(position, position, slice);
    }
  }
  view.dispatch(tr.scrollIntoView());
  return true;
}

const protectedCommentKey = new PluginKey<LocatedComment[]>('protected-comment');

/** 当前文档的受保护注释表 (来自 plugin state, 不再每次重扫文档)。 */
function commentsOf(state: EditorState): LocatedComment[] {
  return protectedCommentKey.getState(state) ?? [];
}

/** Protect Flowix-owned hidden comments, without affecting ordinary comments. */
export const ProtectedComment = Extension.create({
  name: 'protectedComment',
  priority: 1100,
  addProseMirrorPlugins() {
    return [new Plugin<LocatedComment[]>({
      key: protectedCommentKey,
      state: {
        // 建 state 时扫一次 (文档装载/常驻实例重建时才发生), 之后靠事务维护。
        init: (_config, state) => protectedComments(state.doc),
        apply(tr, value) {
          if (!tr.docChanged) return value;
          // 整篇替换 (装载/外部写入)：只有这里会引入或清空受保护注释, 扫一次。
          if (tr.getMeta(REPLACE_PROTECTED_COMMENTS_META)) return protectedComments(tr.doc);
          const verified = tr.getMeta(VERIFIED_COMMENTS_META) as LocatedComment[] | undefined;
          if (verified) return verified;
          if (value.length === 0) {
            // 绝大多数文档走这里: 没有受保护注释, 也不会有事务把它们插进来。
            return insertionMayAddProtectedComment(tr) ? protectedComments(tr.doc) : value;
          }
          return protectedComments(tr.doc);
        },
      },
      filterTransaction(tr, state) {
        if (!tr.docChanged || tr.getMeta(REPLACE_PROTECTED_COMMENTS_META)) return true;
        const before = commentsOf(state);
        // 没有受保护注释的文档直接放行: 这是绝大多数按键的路径, 零全文档扫描。
        if (!before.length) return true;
        const after = protectedComments(tr.doc);
        // A matching count/content also allows normal edits to move comments as
        // surrounding text changes, while rejecting deletion or modification.
        const allowed = before.length <= after.length
          && before.every(({ node }, i) => node.eq(after[i].node));
        if (allowed) tr.setMeta(VERIFIED_COMMENTS_META, after);
        return allowed;
      },
      props: {
        handleKeyDown(view, event) {
          if ((event.key === 'Backspace' || event.key === 'Delete') && !view.state.selection.empty) {
            return deleteAroundComments(view);
          }
          return false;
        },
        handleTextInput(view, _from, _to, text) {
          return deleteAroundComments(view, text);
        },
        handlePaste(view, _event, slice) {
          return deleteAroundComments(view, undefined, slice);
        },
        handleDOMEvents: {
          cut(view, event) {
            const { from, to } = view.state.selection;
            if (!event.clipboardData || !commentsOf(view.state).some(({ node, pos }) => pos < to && pos + node.nodeSize > from)) return false;
            const clipboard = view.serializeForClipboard(view.state.selection.content());
            event.clipboardData.clearData();
            event.clipboardData.setData('text/html', clipboard.dom.innerHTML);
            event.clipboardData.setData('text/plain', clipboard.text);
            event.preventDefault();
            return deleteAroundComments(view);
          },
        },
      },
    })];
  },
});
