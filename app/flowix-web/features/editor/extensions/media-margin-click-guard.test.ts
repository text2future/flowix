import { Editor, Extension, Node, type Content, type Extensions } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMediaMarginClickGuardPlugin } from './media-margin-click-guard';
import { createTablePlugin } from './table/table-plugin';

const editors: Editor[] = [];

// jsdom 的 Selection 没有 modify()；未吞掉的点击走 PM 默认链路后，
// selectionToDOM 同步 DOM 选区时会调用它。测试以 PM state 为准，
// DOM 选区同步做成 no-op 即可（按 vitest.setup.ts 的缺 API 惯例局部补齐）。
if (typeof Selection !== 'undefined' && typeof Selection.prototype.modify !== 'function') {
  Selection.prototype.modify = function modify(): void {};
}

afterEach(() => {
  editors.splice(0).forEach(editor => editor.destroy());
  vi.restoreAllMocks();
});

function createEditor(extensions: Extensions, content: Content): Editor {
  const editor = new Editor({ element: document.createElement('div'), extensions, content });
  editors.push(editor);
  return editor;
}

function mockPosAtCoords(editor: Editor, pos: number, inside: number = -1): void {
  vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos, inside, affinity: -1 });
}

const GuardHost = Extension.create({
  name: 'guardHost',
  addProseMirrorPlugins() { return [createMediaMarginClickGuardPlugin()]; },
});

const fakeImage = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  // 带真实 NodeView 的类名，使「点击节点 DOM」场景与线上一致（guard 放行）。
  renderHTML: () => ['figure', { class: 'editor-image-attachment' }],
});

const baseExtensions: Extensions = [
  StarterKit.configure({ gapcursor: false, trailingNode: false }),
  fakeImage,
  GuardHost,
];

const docAroundImage = { type: 'doc', content: [
  { type: 'paragraph', content: [{ type: 'text', text: 'before' }] },
  { type: 'image' },
  { type: 'paragraph', content: [{ type: 'text', text: 'after' }] },
] };

function dispatchClick(view: Editor['view']): void {
  view.dom.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
  view.dom.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
}

describe('media margin click guard', () => {
  it('swallows clicks in the margin gap adjacent to a media block', () => {
    const editor = createEditor(baseExtensions, docAroundImage);
    const selectionBefore = editor.state.selection.from;
    // p('before') 占 8：pos 8 是第一段与 image 之间的块级边界，紧邻 image。
    mockPosAtCoords(editor, 8);

    dispatchClick(editor.view);

    // 什么都不做：既不落光标，也不选中。
    expect(editor.state.selection.from).toBe(selectionBefore);
  });

  it('keeps ordinary text clicks that resolve inside a textblock', () => {
    const editor = createEditor(baseExtensions, docAroundImage);
    // pos 2 在第一段文本行盒内部，是正常文本点击。
    mockPosAtCoords(editor, 2, 1);

    dispatchClick(editor.view);

    expect(editor.state.selection.from).toBe(2);
  });

  it('keeps the caret fallback for gaps between paragraphs', () => {
    const editor = createEditor(baseExtensions, { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'before' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'after' }] },
    ] });
    // 两段之间的边界不紧邻媒体块：默认兜底（光标落到上/下段落）保持不变。
    mockPosAtCoords(editor, 8);

    dispatchClick(editor.view);

    expect([7, 9]).toContain(editor.state.selection.from);
  });

  it('still selects the media node when clicking the node DOM itself', () => {
    const editor = createEditor(baseExtensions, docAroundImage);
    // 点击目标是媒体 NodeView DOM（.editor-image-attachment）→ guard 放行，
    // ProseMirror 走 NodeSelection。image 节点占 8..9。
    mockPosAtCoords(editor, 8, 8);
    const figure = editor.view.dom.querySelector('figure');
    expect(figure).not.toBeNull();

    figure!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    figure!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));

    expect(editor.state.selection.from).toBe(8);
    expect(editor.state.selection.to).toBe(9);
  });

  it('suppresses scroll-to-selection for media node selections only', () => {
    const editor = createEditor(baseExtensions, docAroundImage);
    // PM 的 scrollToSelection 会依次征询各插件的 handleScrollToSelection；
    // 媒体块 NodeSelection 返回 true（不滚动），文本选区返回 false（正常滚动）。
    const consult = (): boolean => {
      let value = false;
      editor.view.someProp('handleScrollToSelection', f => { value = f(editor.view); });
      return value;
    };

    editor.commands.setTextSelection(2);
    expect(consult()).toBe(false);

    editor.commands.setNodeSelection(8);
    expect(consult()).toBe(true);
  });
});

describe('table gap click guard', () => {
  const tableDoc = '<p>before</p><table><tr><td><p>Cell</p></td></tr></table>';
  const tableExtensions: Extensions = [
    StarterKit.configure({ gapcursor: false, trailingNode: false }),
    createTablePlugin(),
    GuardHost,
  ];

  it('does nothing when clicking non-cell parts of the table node view', () => {
    const editor = createEditor(tableExtensions, tableDoc);
    editor.commands.setTextSelection(2);
    const selectionBefore = editor.state.selection.from;

    // 表格元素、rail 空隙（padding 0 60px 28px 14px）、滚动框空白都属于
    // 非 cell 区域：光标不动。
    for (const selector of ['table', '.markdown-table-rail', '.markdown-table-scrollbar']) {
      const dom = editor.view.dom.querySelector(selector);
      expect(dom, selector).not.toBeNull();
      dom!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
      dom!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));
      expect(editor.state.selection.from, selector).toBe(selectionBefore);
    }
  });

  it('does not snap the caret into the first cell from the gap above the table', () => {
    const editor = createEditor(tableExtensions, tableDoc);
    editor.commands.setTextSelection(2);
    // 表格上方空隙点击：PM 的 posAtCoords 就近吸附进第一个单元格段落
    // （表格 8..20，cell 10..18，段落 11..17，文本 12..16）。
    mockPosAtCoords(editor, 13, 11);

    dispatchClick(editor.view);

    // 什么都不做：光标不进单元格，也不落到上下段落。
    expect(editor.state.selection.from).toBe(2);
  });

  it('keeps ordinary clicks inside a cell', () => {
    const editor = createEditor(tableExtensions, tableDoc);
    editor.commands.setTextSelection(2);
    mockPosAtCoords(editor, 13, 11);
    const paragraph = editor.view.dom.querySelector('td p');
    expect(paragraph).not.toBeNull();

    paragraph!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }));
    paragraph!.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, button: 0 }));

    expect(editor.state.selection.from).toBe(13);
  });
});
