import { createOverlayScrollbarDom, type OverlayScrollbarDomController } from '@shared/ui/overlay-scrollbar-dom';
import { Extension } from '@tiptap/core';
import { TableCell } from '@tiptap/extension-table-cell';
import { TableHeader } from '@tiptap/extension-table-header';
import { TableRow } from '@tiptap/extension-table-row';
import { TableView } from '@tiptap/extension-table';
import { DOMParser as ProseMirrorDOMParser, DOMSerializer, Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';

import { createTableEdgeInsertPlugin, type TableEdgeInsertLabels } from '@features/editor/extensions/table/table-edge-insert-plugin';
import { changedTextblockRanges } from '@features/editor/extensions/shared/textblock-ranges';
import { createTableColumnDecorationsPlugin } from '@features/editor/extensions/table/table-column-decorations';
import { createTableResizeIndicatorPlugin } from './table-resize-indicator';
import { createTableTextSelectionPlugin } from './table-text-selection';
import { createTableReorderPlugin, type TableReorderLabels } from './table-reorder';
import { createTableEditingCellPlugin } from './table-editing-cell';
import { createTableSelectionFramePlugin } from './table-selection-frame';
import { createTableCompositionPlugin } from './table-composition';
import { createEditorTable } from '@features/editor/extensions/table/flowix-table';
import { normalizeTableStyleId, TablePresentation } from '@features/editor/extensions/table/table-presentation';

import { createTableBreakoutPlugin } from './table-breakout';
import { createTableFixedWidthsPlugin, TABLE_CELL_MIN_WIDTH } from './table-fixed-widths';

const TABLE_RESIZE_HANDLE_WIDTH = 8;

// Normalize legacy HTML before schema parsing, so unsupported blocks keep their
// text when the cell schema becomes more restrictive.
function cellExtensions() {
  const extendCell = (base: typeof TableCell, tag: 'td' | 'th') => base.extend({
    content: '(paragraph | list)+',
    addNodeView() {
      return ({ node, view }) => {
        const renderCell = (current: ProseMirrorNode) => {
          const spec = current.type.spec.toDOM!(current);
          return DOMSerializer.renderSpec(view.dom.ownerDocument, spec).dom as HTMLElement;
        };
        const dom = renderCell(node);
        const contentDOM = view.dom.ownerDocument.createElement('div');
        contentDOM.className = 'flowix-table-cell-content';
        dom.appendChild(contentDOM);
        let renderedAttributes = new Set(dom.getAttributeNames());
        return {
          dom,
          contentDOM,
          update(updated: ProseMirrorNode) {
            if (updated.type !== node.type) return false;
            const next = renderCell(updated);
            const nextAttributes = new Set(next.getAttributeNames());
            for (const name of renderedAttributes) if (!nextAttributes.has(name)) dom.removeAttribute(name);
            for (const name of nextAttributes) {
              const value = next.getAttribute(name)!;
              if (dom.getAttribute(name) !== value) dom.setAttribute(name, value);
            }
            renderedAttributes = nextAttributes;
            return true;
          },
        };
      };
    },
    parseHTML() {
      return [{
        tag,
        getContent: (element, schema) => {
          const copy = (element as HTMLElement).cloneNode(true) as HTMLElement;
          copy.querySelectorAll('h1,h2,h3,h4,h5,h6,pre').forEach(block => {
            const paragraph = copy.ownerDocument.createElement('p');
            if (block.tagName === 'PRE') {
              const lines = (block.textContent ?? '').split('\n');
              lines.forEach((line, index) => {
                if (index) paragraph.appendChild(copy.ownerDocument.createElement('br'));
                paragraph.appendChild(copy.ownerDocument.createTextNode(line));
              });
            } else {
              while (block.firstChild) paragraph.appendChild(block.firstChild);
            }
            block.replaceWith(paragraph);
          });
          copy.querySelectorAll('blockquote').forEach(block => {
            const wrapper = copy.ownerDocument.createElement('div');
            while (block.firstChild) wrapper.appendChild(block.firstChild);
            block.replaceWith(wrapper);
          });
          const cellType = schema.nodes[tag === 'td' ? 'tableCell' : 'tableHeader'];
          return ProseMirrorDOMParser.fromSchema(schema).parse(copy, {
            topNode: cellType.createAndFill()!,
          }).content;
        },
      }];
    },
  });
  return [extendCell(TableHeader, 'th'), extendCell(TableCell, 'td')];
}

// List items have a shared, permissive schema outside tables. Normalize any
// unsupported blocks introduced inside a cell without changing other lists.
//
// 只扫「本次变更落到的单元格」: 不一致的块只能由变更产生, 而在变更之前这些单元格
// 是满足约束的 (每个事务都修复过)。之前是无条件 `doc.descendants` 扫全篇 ——
// 文档里没有表格也要付一次 200KB 文档 ~1.2ms 的遍历。
function changedCellTargets(
  doc: ProseMirrorNode,
  transactions: readonly Transaction[],
): Map<number, ProseMirrorNode> {
  const cells = new Map<number, ProseMirrorNode>();
  const addEnclosingCell = (pos: number) => {
    const clamped = Math.max(0, Math.min(pos, doc.content.size));
    const $pos = doc.resolve(clamped);
    for (let depth = $pos.depth; depth > 0; depth -= 1) {
      const node = $pos.node(depth);
      if (node.type.name !== 'tableCell' && node.type.name !== 'tableHeader') continue;
      cells.set($pos.before(depth), node);
      return;
    }
  };
  for (const { from, to } of changedTextblockRanges(transactions, doc)) {
    // 变更落在单元格内部时, 文本块本身不含单元格 —— 沿祖先链找。
    addEnclosingCell(from);
    addEnclosingCell(to);
    // 整块插入 (粘贴/装载) 时, 单元格可能整个都在变更范围内。
    doc.nodesBetween(from, to, (node, pos) => {
      if (node.type.name !== 'tableCell' && node.type.name !== 'tableHeader') return true;
      cells.set(pos, node);
      return false;
    });
  }
  return cells;
}

function restrictCellListBlocks() {
  return new Plugin({
    key: new PluginKey('restrictCellListBlocks'),
    appendTransaction(transactions, _oldState, state) {
      if (!transactions.some(transaction => transaction.docChanged)) return null;
      const cells = changedCellTargets(state.doc, transactions);
      if (!cells.size) return null;
      const replacements: { pos: number; node: ProseMirrorNode }[] = [];
      for (const [pos, cell] of cells) {
        cell.descendants((child, offset, parent) => {
          if (child.isInline || !parent || !['listItem', 'taskItem'].includes(parent.type.name)) return true;
          if (child.type.name === 'paragraph' || child.type.spec.group?.split(' ').includes('list')) return true;
          replacements.push({ pos: pos + 1 + offset, node: child });
          return false;
        });
      }
      if (!replacements.length) return null;
      const tr = state.tr;
      for (const { pos, node } of replacements.reverse()) {
        const paragraph = state.schema.nodes.paragraph;
        const lines = node.textContent.split('\n');
        const text = lines.flatMap((line, index) => [
          ...(index && state.schema.nodes.hardBreak ? [state.schema.nodes.hardBreak.create()] : []),
          ...(line ? [state.schema.text(line)] : []),
        ]);
        const content = paragraph.validContent(node.content)
          ? node.content
          : Fragment.fromArray(text);
        tr.replaceWith(pos, pos + node.nodeSize, paragraph.create(null, content));
      }
      return tr;
    },
  });
}

/** TableView builds its own DOM instead of using the table's renderHTML attrs. */
class FlowixTableView extends TableView {
  private scrollbar: OverlayScrollbarDomController;
  constructor(node: ProseMirrorNode, cellMinWidth: number) {
    super(node, cellMinWidth);
    this.scrollbar = createOverlayScrollbarDom(this.dom.ownerDocument, {
      horizontal: true,
      observeContent: true,
      frameClassName: 'overlay-scrollbar-frame--custom-mac markdown-table-scrollbar',
      scrollerClassName: 'tableWrapper',
    });
    const rail = this.dom.ownerDocument.createElement('div');
    rail.className = 'markdown-table-rail';
    rail.append(this.table);
    this.scrollbar.scroller.append(rail);
    this.dom = this.scrollbar.frame;
    this.updateStyle(node);
  }

  update(node: ProseMirrorNode): boolean {
    if (!super.update(node)) return false;
    this.updateStyle(node);
    this.scrollbar.update({ reveal: false, schedule: false });
    return true;
  }

  destroy(): void {
    this.scrollbar.destroy();
  }

  stopEvent(event: Event): boolean {
    if (!(event.target instanceof Element)) return false;
    const target = event.target;
    if (target.closest('.overlay-scrollbar-thumb, .overlay-scrollbar-track, .table-edge-insert-button, .table-edge-insert-hover-zone, .table-reorder-handle')) {
      return true;
    }
    // 点击表格非 cell 区域（边框 / colgroup / rail 与滚动框空隙）不做任何处理：
    // ProseMirror 的 Selection.near 兜底会把光标塞进表格第一个单元格。
    // stopEvent 只对节点视图 DOM 内命中的事件调用，所以这条规则覆盖整个
    // 表格 NodeView；单元格内部（含列宽把手）仍走默认选中链路。
    if (event.type === 'mousedown' && !target.closest('td, th')) {
      return true;
    }
    return false;
  }

  private updateStyle(node: ProseMirrorNode): void {
    const styleId = normalizeTableStyleId(node.attrs.styleId);
    const current = this.table.getAttribute('data-flowix-table-style');
    if (styleId === 'default') {
      if (current !== null) this.table.removeAttribute('data-flowix-table-style');
      return;
    }
    // Same-value setAttribute still invalidates style for the table subtree.
    if (current !== styleId) this.table.setAttribute('data-flowix-table-style', styleId);
  }
}

export interface TablePluginOptions {
  /** Copy for DOM controls the plugins create outside React (edge insert buttons). */
  labels?: TableEdgeInsertLabels & TableReorderLabels;
}

/** Each editor owns its table renderer and schema binding. */
export function createTablePlugin({ labels }: TablePluginOptions = {}) {
  const table = createEditorTable().configure({
    resizable: true,
    handleWidth: TABLE_RESIZE_HANDLE_WIDTH,
    cellMinWidth: TABLE_CELL_MIN_WIDTH,
    View: FlowixTableView,
  });

  return Extension.create({
    name: 'tablePlugin',

    addExtensions() {
      return [table, TableRow, ...cellExtensions(), TablePresentation];
    },

    addProseMirrorPlugins() {
      return [
        createTableFixedWidthsPlugin(),
        restrictCellListBlocks(),
        createTableBreakoutPlugin(),
        createTableCompositionPlugin(),
        createTableEdgeInsertPlugin(this.editor, labels),
        createTableReorderPlugin(labels),
        createTableResizeIndicatorPlugin(),
        createTableColumnDecorationsPlugin(),
        createTableEditingCellPlugin(),
        createTableSelectionFramePlugin(),
        createTableTextSelectionPlugin(),
      ];
    },
  });
}
