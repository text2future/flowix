import Papa from 'papaparse';
import { Fragment, type Node as ProseMirrorNode, type Slice } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import { EditorState } from '@tiptap/pm/state';
import { CellSelection, TableMap, addColumn, addRow, isInTable, selectedRect, __pastedCells } from '@tiptap/pm/tables';
import type { EditorView } from '@tiptap/pm/view';
import { translate } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { getCurrentAppLanguage } from '@features/preferences/public/runtime-api';
import { isStandaloneHtmlTable } from './html';
import { hasImportableHtml, isInternalEditorHtml, sanitizeExternalHtml } from './html-sanitizer';
import { htmlTableToTableContent } from './table';
import type { ClipboardSnapshot } from './clipboard';

const MAX_PASTE_CELLS = 10000;
const MAX_PASTE_AXIS = 200;

type CellGrid = Fragment[][];

function gridFromTable(table: ProseMirrorNode): CellGrid | null {
  const map = TableMap.get(table);
  if (!map.width || !map.height || map.problems?.length || map.width > MAX_PASTE_AXIS || map.height > MAX_PASTE_AXIS || map.width * map.height > MAX_PASTE_CELLS) return null;
  const seen = new Set<number>();
  return Array.from({ length: map.height }, (_, row) => Array.from({ length: map.width }, (_, column) => {
    const offset = map.map[row * map.width + column];
    if (seen.has(offset)) return Fragment.empty;
    seen.add(offset);
    return table.nodeAt(offset)?.content ?? Fragment.empty;
  }));
}

function clipboardGrid(view: EditorView, snapshot: ClipboardSnapshot): CellGrid | 'too-large' | null {
  if (snapshot.html && isStandaloneHtmlTable(snapshot.html)) {
    const html = isInternalEditorHtml(snapshot.html) ? snapshot.html : sanitizeExternalHtml(snapshot.html);
    const json = htmlTableToTableContent(html, view.state.schema);
    if (json) {
      try {
        const table = view.state.schema.nodeFromJSON(json);
        const map = TableMap.get(table);
        if (map.width > MAX_PASTE_AXIS || map.height > MAX_PASTE_AXIS || map.width * map.height > MAX_PASTE_CELLS) return 'too-large';
        return gridFromTable(table);
      } catch { return null; }
    }
    return null;
  }
  // Rich non-table HTML owns its text fallback, including literal tabs.
  if (snapshot.html && hasImportableHtml(snapshot.html)) return null;
  // A newline alone is ordinary multiline text; a tab identifies tabular text.
  if (!snapshot.text.includes('\t')) return null;
  const parsed = Papa.parse<string[]>(snapshot.text, { delimiter: '\t', skipEmptyLines: false });
  if (parsed.errors.length) return null;
  const rows = parsed.data;
  if (/\r?\n$/.test(snapshot.text) && rows.at(-1)?.length === 1 && rows.at(-1)?.[0] === '') rows.pop();
  if (rows.length > MAX_PASTE_AXIS) return 'too-large';
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  if (width > MAX_PASTE_AXIS || width * rows.length > MAX_PASTE_CELLS) return 'too-large';
  if (!width || !rows.length) return null;
  const { paragraph, hardBreak } = view.state.schema.nodes;
  return rows.map(row => Array.from({ length: width }, (_, col) => {
    const lines = (row[col] ?? '').replace(/\r\n?/g, '\n').split('\n');
    const nodes = lines.flatMap((line, index) => [
      ...(index && hardBreak ? [hardBreak.create()] : []),
      ...(line ? [view.state.schema.text(line)] : []),
    ]);
    return Fragment.from(paragraph.create(null, nodes));
  }));
}

/** Serialize a rectangular selection as interoperable, quoted TSV. */
export function serializeTableSelection(slice: Slice, view: EditorView): string | null {
  if (!(view.state.selection instanceof CellSelection)) return null;
  const cells = __pastedCells(slice);
  if (!cells) return null;
  const { table, tableRow } = view.state.schema.nodes;
  const node = table.create(null, cells.rows.map(row => tableRow.create(null, row)));
  const grid = gridFromTable(node);
  if (!grid) return null;
  const rows = grid.map(row => row.map(content => content.textBetween(0, content.size, '\n', '\n')));
  return Papa.unparse(rows, { delimiter: '\t', newline: '\n', quotes: value => /[\t\r\n"]/.test(String(value)) });
}

/** Paste tabular clipboard content without replacing target cell attributes. */
export function pasteTableCells(view: EditorView, snapshot: ClipboardSnapshot): boolean {
  // Spreadsheet clipboards can expose a screenshot as a file alongside their
  // HTML table and TSV. Prefer the tabular representation inside a table.
  if (!view.editable || !isInTable(view.state)) return false;
  const grid = clipboardGrid(view, snapshot);
  if (!grid) return false;
  if (grid === 'too-large') {
    toast.error(translate(getCurrentAppLanguage(), 'editor.table.pasteTooLarge'));
    return true;
  }
  const sourceHeight = grid.length;
  const sourceWidth = grid[0].length;
  const selection = view.state.selection;
  const rect = selectedRect(view.state);
  const selectedWidth = rect.right - rect.left;
  const selectedHeight = rect.bottom - rect.top;
  const useSelection = selection instanceof CellSelection && (selectedWidth > 1 || selectedHeight > 1);
  const width = useSelection ? selectedWidth : sourceWidth;
  const height = useSelection ? selectedHeight : sourceHeight;
  const right = rect.left + width;
  const bottom = rect.top + height;
  const fail = () => {
    toast.error(translate(getCurrentAppLanguage(), 'editor.table.pasteMergedConflict'));
    return true;
  };
  const growsTable = right > rect.map.width || bottom > rect.map.height;
  const nextWidth = Math.max(right, rect.map.width);
  const nextHeight = Math.max(bottom, rect.map.height);
  if (width > MAX_PASTE_AXIS || height > MAX_PASTE_AXIS || width * height > MAX_PASTE_CELLS
      || (growsTable && (nextWidth > MAX_PASTE_AXIS || nextHeight > MAX_PASTE_AXIS || nextWidth * nextHeight > MAX_PASTE_CELLS))) {
    toast.error(translate(getCurrentAppLanguage(), 'editor.table.pasteTooLarge'));
    return true;
  }
  // Do not discard values or partially overwrite an existing merged cell.
  for (let row = rect.top; row < Math.min(bottom, rect.map.height); row++) {
    for (let col = rect.left; col < Math.min(right, rect.map.width); col++) {
      const offset = rect.map.map[row * rect.map.width + col];
      const cell = rect.table.nodeAt(offset);
      if (!cell || cell.attrs.colspan > 1 || cell.attrs.rowspan > 1) return fail();
    }
  }
  const tr = closeHistory(view.state.tr);
  let table = rect.table;
  let map = rect.map;
  const refresh = () => {
    table = tr.doc.nodeAt(rect.tableStart - 1)!;
    map = TableMap.get(table);
  };
  while (map.width < right) {
    // addColumn maps positions through every step in its transaction. Start
    // with an empty mapping for each newly measured table, then append its
    // steps to the single history transaction.
    const expansion = EditorState.create({ doc: tr.doc }).tr;
    addColumn(expansion, { ...rect, table, map }, map.width);
    expansion.steps.forEach(step => tr.step(step));
    refresh();
  }
  while (map.height < bottom) {
    addRow(tr, { ...rect, table, map }, map.height);
    refresh();
  }
  const replacements: { pos: number; cell: ProseMirrorNode; content: Fragment }[] = [];
  for (let row = rect.top; row < bottom; row++) for (let col = rect.left; col < right; col++) {
    const offset = map.map[row * map.width + col];
    const cell = table.nodeAt(offset)!;
    const source = grid[(row - rect.top) % sourceHeight][(col - rect.left) % sourceWidth];
    const content = source.size ? source : Fragment.from(view.state.schema.nodes.paragraph.create());
    if (!cell.type.validContent(content)) return fail();
    replacements.push({ pos: rect.tableStart + offset, cell, content });
  }
  for (const { pos, cell, content } of replacements.reverse()) {
    tr.replaceWith(pos + 1, pos + cell.nodeSize - 1, content);
  }
  const updatedTable = tr.doc.nodeAt(rect.tableStart - 1)!;
  const updatedMap = TableMap.get(updatedTable);
  const first = rect.tableStart + updatedMap.map[rect.top * updatedMap.width + rect.left];
  const last = rect.tableStart + updatedMap.map[(bottom - 1) * updatedMap.width + right - 1];
  tr.setSelection(CellSelection.create(tr.doc, first, last));
  view.dispatch(tr.scrollIntoView());
  return true;
}
