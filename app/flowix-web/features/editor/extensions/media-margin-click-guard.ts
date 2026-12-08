import { NodeSelection, Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/**
 * 媒体块 / 表格 margin 空隙点击守卫。
 *
 * 图片（编辑器附件图、preserved-html 媒体块）是 atom 块节点：点击节点 DOM
 * 本身得到 NodeSelection，但点击节点 margin 与相邻块之间的空隙时，
 * ProseMirror 的 posAtCoords 兜底逻辑会把光标放到块的上一行末/下一行首。
 * 表格更糟：表格上方/下方的块间空隙点击会被就近吸附进单元格——最常见的是
 * 光标直接落到表格第一个单元格。按需求把这类点击吞掉——不做任何处理
 * （不选中、不落光标）。
 *
 * 判定口径：
 *  - 命中媒体 NodeView DOM（.editor-image-attachment / .editor-preserved-html）
 *    → 正常节点点击，放行；
 *  - 解析位置落在文本块行盒内部：
 *    · 落点在单元格 DOM 内（td/th）→ 正常单元格点击，放行；
 *    · 吸附结果在单元格内而点击落点不在任何单元格内 → 空隙就近吸附 → 吞掉；
 *    · 其余 → 正常文本点击，放行；
 *  - 其余落点（块级边界）且前后紧邻下述节点 → 吞掉。
 *  - 选中媒体块（NodeSelection）时不做 scrollIntoView：PM 默认把整个节点
 *    矩形滚进视口，点击视口边缘或高度超屏的大图时内容整体跳动，视觉上
 *    表现为“节点位置移动”。选中描边就是全部反馈，不再滚动。
 *
 * BlockGapCursor 的间隙热区（.editor-block-gap__hit）有自己的 mousedown 接管
 * （GapCursor + Enter 建段），且 widget 自带 stopEvent，本插件不会被调用到；
 * closest 检查作为双保险保留。
 */

const MEDIA_NODEVIEW_SELECTOR = '.editor-image-attachment, .editor-preserved-html';
const GAP_WIDGET_SELECTOR = '.editor-block-gap';
/** img 类媒体块节点（NodeSelection 滚动抑制的范围）。 */
const MEDIA_BLOCK_TYPES = new Set(['image', 'preservedHtmlBlock']);
/** 块级边界紧邻这些节点时，空隙点击吞掉（PM 兜底会选中或落光标进去）。 */
const ADJACENT_SWALLOW_TYPES = new Set([...MEDIA_BLOCK_TYPES, 'table']);

function isAdjacentSwallowBlock($pos: ReturnType<EditorView['state']['doc']['resolve']>): boolean {
  return [$pos.nodeBefore, $pos.nodeAfter]
    .some(node => node !== null && ADJACENT_SWALLOW_TYPES.has(node.type.name));
}

/** 解析位置是否落在表格单元格（cell/header_cell）内部。 */
function isInsideTableCell($pos: ReturnType<EditorView['state']['doc']['resolve']>): boolean {
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const role = $pos.node(depth).type.spec.tableRole;
    if (role === 'cell' || role === 'header_cell') return true;
  }
  return false;
}

export function createMediaMarginClickGuardPlugin(): Plugin {
  return new Plugin({
    props: {
      // PM 滚动钩子：媒体块的 NodeSelection 不滚进视口（见文件头注释）。
      handleScrollToSelection(view) {
        const { selection } = view.state;
        return selection instanceof NodeSelection && selection.node !== null
          && MEDIA_BLOCK_TYPES.has(selection.node.type.name);
      },
      handleDOMEvents: {
        mousedown(view, event) {
          if (!view.editable || event.button !== 0 || event.defaultPrevented) return false;
          const target = event.target;
          if (!(target instanceof Element) || !view.dom.contains(target)) return false;
          if (target.closest(MEDIA_NODEVIEW_SELECTOR) || target.closest(GAP_WIDGET_SELECTOR)) return false;
          const found = view.posAtCoords({ left: event.clientX, top: event.clientY });
          if (!found) return false;
          const $pos = view.state.doc.resolve(found.pos);
          if ($pos.parent.isTextblock) {
            // ProseMirror 对块间空隙的就近吸附：吸附结果进了单元格，而点击
            // 落点根本不在单元格 DOM 内 → 这是表格上/下方空隙的误吸附，吞掉。
            // 真实单元格点击的落点在 td/th 内，放行。
            if (isInsideTableCell($pos) && !target.closest('td, th')) {
              event.preventDefault();
              return true;
            }
            return false;
          }
          if (!isAdjacentSwallowBlock($pos)) return false;
          // 媒体块 / 表格的 margin 空隙：不做任何处理。
          event.preventDefault();
          return true;
        },
      },
    },
  });
}
