import { afterEach, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { CellSelection, TableMap } from '@tiptap/pm/tables';
import { createTablePlugin } from '../table/table-plugin';
import { pasteTableCells, serializeTableSelection } from './table-cell-paste';
import type { ClipboardSnapshot } from './clipboard';
import ManagedPasteRules, { pasteClipboardSnapshot } from './index';

vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn() } }));
let editor: Editor;
afterEach(() => editor?.destroy());
function setup(html = '<table><tr><th>A</th><th>B</th></tr><tr><td>C</td><td>D</td></tr></table>') {
  editor = new Editor({ extensions: [StarterKit, createTablePlugin(), ManagedPasteRules], content: html });
  return editor;
}
function snapshot(text: string, html = ''): ClipboardSnapshot {
  return { text, html, markdown: '', files: [], types: ['text/plain'], uriList: [], sourceMime: 'text/plain' };
}
function select(row: number, col: number, endRow = row, endCol = col) {
  const map = TableMap.get(editor.state.doc.firstChild!);
  editor.view.dispatch(editor.state.tr.setSelection(CellSelection.create(editor.state.doc,
    1 + map.map[row * map.width + col], 1 + map.map[endRow * map.width + endCol])));
}

it('pastes quoted TSV into cells, expands the table, keeps headers and supports undo', () => {
  setup();
  select(0, 1);
  const before = editor.state.doc.toJSON();
  expect(pasteTableCells(editor.view, snapshot('"a\tb"\tX\n"line\nnext"\tY'))).toBe(true);
  const table = editor.state.doc.firstChild!;
  expect(TableMap.get(table).width).toBe(3);
  expect(table.child(0).child(1).type.name).toBe('tableHeader');
  expect(table.child(0).child(1).textContent).toBe('a\tb');
  expect(table.child(0).child(2).textContent).toBe('X');
  expect(table.child(1).child(1).textBetween(0, table.child(1).child(1).content.size, '\n', '\n')).toBe('line\nnext');
  expect(editor.commands.undo()).toBe(true);
  expect(editor.state.doc.toJSON()).toEqual(before);
});

it('pastes HTML cell contents without replacing destination header or formatting attributes', () => {
  setup();
  select(0, 0);
  const before = editor.state.doc.firstChild!.firstChild!.firstChild!.attrs;
  expect(pasteTableCells(editor.view, snapshot('X\tY', '<table><tr><td><p><strong>X</strong></p></td><td>Y</td></tr></table>'))).toBe(true);
  const cell = editor.state.doc.firstChild!.firstChild!.firstChild!;
  expect(cell.type.name).toBe('tableHeader');
  expect(cell.attrs).toEqual(before);
  expect(cell.firstChild!.firstChild!.marks[0].type.name).toBe('bold');
  expect(editor.state.doc.firstChild!.firstChild!.child(1).textContent).toBe('Y');
});

it('repeats a source to fill a selected rectangle and serializes the result as TSV', () => {
  setup();
  select(0, 0, 1, 1);
  expect(pasteTableCells(editor.view, snapshot('X\tY'))).toBe(true);
  expect(serializeTableSelection(editor.state.selection.content(), editor.view)).toBe('X\tY\nX\tY');
});

it('does not discard values when the destination contains merged cells', () => {
  setup('<table><tr><td colspan="2">merged</td></tr><tr><td>C</td><td>D</td></tr></table>');
  select(0, 0);
  const before = editor.state.doc;
  expect(pasteTableCells(editor.view, snapshot('X\tY'))).toBe(true);
  expect(editor.state.doc.eq(before)).toBe(true);
});

it('leaves ordinary multiline text to the normal paste path', () => {
  setup();
  select(1, 0);
  expect(pasteTableCells(editor.view, snapshot('first\nsecond'))).toBe(false);
});

it('uses the same cell paste path for a programmatic clipboard snapshot', () => {
  setup();
  select(1, 0);
  expect(pasteClipboardSnapshot(editor, snapshot('x\ty\nz\tw'))).toBe(true);
  const table = editor.state.doc.firstChild!;
  expect(table.childCount).toBe(3);
  expect(table.child(1).child(0).textContent).toBe('x');
  expect(table.child(2).child(1).textContent).toBe('w');
});

it('intercepts a native clipboard event before the generic TSV rule', () => {
  setup();
  select(0, 0);
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: {
    types: ['text/plain'], files: [], getData: (type: string) => type === 'text/plain' ? 'x\ty\nz\tw' : '',
  } });
  editor.view.dom.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(editor.state.doc.firstChild!.child(1).child(1).textContent).toBe('w');
});

it('prefers a spreadsheet table over an image representation in the same clipboard', () => {
  setup();
  select(0, 0);
  const text = 'gemini-4-argon\t7\t0.35\t35\r\ngemini-4-hydrogen\t5.25\t0.263\t26.25\r\ngemini-3.8-flash\t2.625\t0.263\t13.125';
  const html = '<html><head><meta name="Generator" content="Microsoft Excel"><style>.et { color: black }</style></head><body><!--StartFragment--><table><col><col><col><col><tr><td>gemini-4-argon</td><td>7</td><td>0.35</td><td>35</td></tr><tr><td>gemini-4-hydrogen</td><td>5.25</td><td>0.263</td><td>26.25</td></tr><tr><td>gemini-3.8-flash</td><td>2.625</td><td>0.263</td><td>13.125</td></tr></table><!--EndFragment--></body></html>';
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: {
    types: ['text/plain', 'text/html', 'Files'], files: [new File(['image'], 'image.png', { type: 'image/png' })],
    getData: (type: string) => type === 'text/plain' ? text : type === 'text/html' ? html : '',
  } });
  editor.view.dom.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  const table = editor.state.doc.firstChild!;
  expect(TableMap.get(table)).toMatchObject({ width: 4, height: 3 });
  expect(table.child(0).child(0).textContent).toBe('gemini-4-argon');
  expect(table.child(2).child(3).textContent).toBe('13.125');
});

it('keeps rich text with tabs on the normal paste path', () => {
  setup();
  editor.commands.setTextSelection(2);
  const event = new Event('paste', { bubbles: true, cancelable: true });
  const text = 'bold\ttext\nnext\tline';
  const html = '<p><strong>bold</strong>\ttext</p><p>next\tline</p>';
  Object.defineProperty(event, 'clipboardData', { value: {
    types: ['text/plain', 'text/html'], files: [],
    getData: (type: string) => type === 'text/plain' ? text : type === 'text/html' ? html : '',
  } });
  editor.view.dom.dispatchEvent(event);
  const row = editor.state.doc.firstChild!.firstChild!;
  expect(row.child(1).textContent).toBe('B');
  expect(row.firstChild!.textContent).toContain('bold');
  expect(row.firstChild!.firstChild!.firstChild!.marks.some(mark => mark.type.name === 'bold')).toBe(true);
});

it('allows a small paste into an existing table beyond the expansion limit', () => {
  setup(`<table><tr>${Array.from({ length: 201 }, (_, index) => `<td>${index}</td>`).join('')}</tr></table>`);
  select(0, 199);
  expect(pasteTableCells(editor.view, snapshot('X\tY'))).toBe(true);
  const row = editor.state.doc.firstChild!.firstChild!;
  expect(row.child(199).textContent).toBe('X');
  expect(row.child(200).textContent).toBe('Y');
});

it('checks merged cells without scanning the table map for each target cell', () => {
  setup(`<table>${Array.from({ length: 10 }, () => `<tr>${'<td>x</td>'.repeat(10)}</tr>`).join('')}</table>`);
  select(0, 0);
  const findCell = vi.spyOn(TableMap.prototype, 'findCell');
  try {
    const text = Array.from({ length: 10 }, () => Array(10).fill('x').join('\t')).join('\n');
    expect(pasteTableCells(editor.view, snapshot(text))).toBe(true);
    expect(findCell.mock.calls.length).toBeLessThan(20);
  } finally {
    findCell.mockRestore();
  }
});
