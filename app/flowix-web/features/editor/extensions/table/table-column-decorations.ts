import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { TableMap } from '@tiptap/pm/tables';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

import { insertedContentHasNodeType } from '../shared/inserted-content';
import { resolveComparisonColumn } from './table-presentation';

const tableColumnDecorationsKey = new PluginKey<ColumnDecorationState>('tableColumnDecorations');

interface RelativeDecoration {
  from: number;
  to: number;
  attrs: Record<string, string>;
}

interface ColumnDecorationState {
  decorations: DecorationSet;
  /**
   * Whether the document contained any table when the decorations were built.
   *
   * Only comparison tables produce decorations today, but the guard keys on "any
   * table" on purpose: detecting a `styleId` change to `comparison` without a
   * walk would mean inspecting every step's attribute payload, and the common
   * case (plain tables in a document) is also the case where a cheap rebuild is
   * affordable. Documents with no table at all then pay nothing per keystroke,
   * which is the majority of notes.
   */
  hasTable: boolean;
}

/**
 * Decorations for one table, relative to the table node start.
 *
 * ProseMirror reuses unchanged subtree nodes by identity, so a table keeps its
 * cache entry until something inside it actually changes. Rebuilding the whole
 * document's decorations therefore only costs the walk; TableMap lookups and
 * cell scans are skipped for every untouched comparison table.
 */
const decorationsByTable = new WeakMap<ProseMirrorNode, RelativeDecoration[]>();

function buildTableDecorations(table: ProseMirrorNode): RelativeDecoration[] {
  if (table.attrs.styleId !== 'comparison') return [];

  const map = TableMap.get(table);
  const column = resolveComparisonColumn(table.attrs.comparisonColumn, map.width);
  if (column === null) return [];

  const positions = new Set<number>();
  for (let row = 0; row < map.height; row += 1) {
    positions.add(map.map[row * map.width + column]);
  }

  const decorations: RelativeDecoration[] = [];
  for (const position of positions) {
    const cell = table.nodeAt(position);
    if (!cell || (cell.type.spec.tableRole !== 'cell' && cell.type.spec.tableRole !== 'header_cell')) continue;
    const bounds = map.findCell(position);
    const attrs: Record<string, string> = { 'data-flowix-comparison-column': '' };
    if (bounds.top === 0) attrs['data-flowix-comparison-first'] = '';
    if (bounds.bottom === map.height) attrs['data-flowix-comparison-last'] = '';
    // A merged cell is styled as a whole; these view markers never enter the saved document.
    decorations.push({ from: 1 + position, to: 1 + position + cell.nodeSize, attrs });
  }
  return decorations;
}

function tableDecorations(table: ProseMirrorNode): RelativeDecoration[] {
  const cached = decorationsByTable.get(table);
  if (cached) return cached;
  const built = buildTableDecorations(table);
  decorationsByTable.set(table, built);
  return built;
}

function scanColumnDecorations(doc: ProseMirrorNode): ColumnDecorationState {
  const decorations: Decoration[] = [];
  let hasTable = false;
  doc.descendants((node, tablePosition) => {
    if (node.type.name !== 'table') return;
    hasTable = true;
    for (const relative of tableDecorations(node)) {
      decorations.push(Decoration.node(tablePosition + relative.from, tablePosition + relative.to, relative.attrs));
    }
  });
  return {
    decorations: decorations.length ? DecorationSet.create(doc, decorations) : DecorationSet.empty,
    hasTable,
  };
}

export function createTableColumnDecorationsPlugin(): Plugin<ColumnDecorationState> {
  return new Plugin<ColumnDecorationState>({
    key: tableColumnDecorationsKey,
    state: {
      init: (_config, state) => scanColumnDecorations(state.doc),
      apply: (tr, value) => {
        if (!tr.docChanged) return value;
        // 文档里没有表格时，正常编辑无法凭空造出表格 —— 唯一方式是插入一个。
        // 只看本事务插入的 slice（成本与插入量成正比），命中才需要重扫全文。
        // 没有这条前置判断，每按一个键都要遍历整篇文档，而长笔记里绝大多数
        // 按键与表格无关。
        if (!value.hasTable && !insertedContentHasNodeType(tr, ['table'])) return value;
        return scanColumnDecorations(tr.doc);
      },
    },
    props: {
      decorations(state) {
        return this.getState(state)?.decorations ?? null;
      },
    },
  });
}
