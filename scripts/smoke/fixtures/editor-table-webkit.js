// Open through Vite in Safari/WebKit. Native clicks are recorded separately
// from the synthetic checks, including every selection before mouseup.
import '@features/editor/../../styles/editor.css';
import '@features/editor/../../styles/editor-table-presentation.css';
import '@features/editor/../../styles/overlay-scrollbar.css';
import '@features/editor/../../styles/editor-table-layout.css';
import '@features/editor/../../styles/editor-table-reorder.css';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { CellSelection, columnResizingPluginKey } from '@tiptap/pm/tables';
import { createTablePlugin } from '@features/editor/extensions/table/table-plugin';

const output = document.querySelector('#result');
const ordinary = '<table><tr><th>表头一</th><th>表头二</th><th>表头三</th></tr>'
  + '<tr><td><p>较高的单元格</p><p>第二段</p><p>第三段</p><p>第四段</p><p>第五段</p></td>'
  + '<td><p>多段文字</p><p>第二段</p><ul><li><p>列表</p></li></ul></td><td><p>第二行最后一格</p></td></tr>'
  + '<tr><td><p>第三行第一格</p></td><td><p>第三行第二格</p></td><td><p>第三行第三格</p></td></tr></table><p>表格之后</p>';
const merged = '<table><tr><th>表头一</th><th>表头二</th><th>表头三</th></tr>'
  + '<tr><td><p>较高的单元格</p><p>第二段</p><p>第三段</p><p>第四段</p><p>第五段</p></td>'
  + '<td colspan="2"><p>横向合并格</p></td></tr>'
  + '<tr><td><p>第三行第一格</p></td><td><p>第三行第二格</p></td><td><p>第三行第三格</p></td></tr></table><p>表格之后</p>';
const editor = new Editor({
  element: document.querySelector('#editor'),
  extensions: [StarterKit, createTablePlugin()],
  content: ordinary,
});
const root = editor.view.dom;
const cellAtSelection = () => {
  const sel = editor.state.selection;
  const $pos = sel instanceof CellSelection ? sel.$headCell : sel.$from;
  for (let depth = $pos.depth; depth > 0; depth--) {
    if (['cell', 'header_cell'].includes($pos.node(depth).type.spec.tableRole)) {
      const dom = editor.view.nodeDOM($pos.before(depth));
      return dom?.textContent?.trim() ?? 'unknown';
    }
  }
  return sel instanceof CellSelection ? editor.view.nodeDOM(sel.$headCell.pos)?.textContent?.trim() : 'outside';
};
let pressed = false;
let selections = [];
root.addEventListener('mousedown', () => { pressed = true; selections = []; }, true);
editor.on('transaction', ({ transaction }) => {
  if (pressed && transaction.selectionSet) selections.push(cellAtSelection());
});
document.addEventListener('mouseup', () => {
  if (!pressed) return;
  pressed = false;
  const kind = editor.state.selection instanceof CellSelection ? '单元格选区' : '文本选区';
  const widths = [...root.querySelectorAll('tr:first-child th')].map(cell => Math.round(cell.getBoundingClientRect().width));
  output.textContent = `按下期间：${selections.join(' → ') || '选区未变化'}；抬起后：${cellAtSelection()}；${kind}；列宽：${widths.join(', ')}`;
});
for (const [id, content] of [['normal', ordinary], ['merged', merged]]) {
  document.querySelector(`#${id}`).addEventListener('click', () => {
    editor.commands.setContent(content);
    output.textContent = `已切换：${id === 'normal' ? '普通单元格' : '合并单元格'}`;
  });
}
document.querySelector('#resize').addEventListener('click', () => {
  editor.commands.setContent(ordinary);
  const cell = root.querySelector('tr:first-child th');
  const rect = cell.getBoundingClientRect();
  const x = rect.right - 2;
  const y = rect.top + rect.height / 2;
  const before = rect.width;
  cell.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }));
  const active = columnResizingPluginKey.getState(editor.state).activeHandle;
  cell.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, buttons: 1, clientX: x, clientY: y }));
  const move = new MouseEvent('mousemove', { bubbles: true, button: 0, buttons: 1, clientX: x + 60, clientY: y });
  Object.defineProperty(move, 'which', { value: 1 });
  window.dispatchEvent(move);
  window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, button: 0, clientX: x + 60, clientY: y }));
  const after = root.querySelector('tr:first-child th').getBoundingClientRect().width;
  output.textContent = `列宽拖动验证：${active >= 0 && after > before + 40 ? '通过' : '失败'}；列宽 ${Math.round(before)} → ${Math.round(after)}；活动边界 ${active}`;
});
output.textContent = '就绪：请点击第二行最后一格的下部空白';
