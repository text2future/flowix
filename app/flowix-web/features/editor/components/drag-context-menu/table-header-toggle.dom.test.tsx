import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TextSelection } from '@tiptap/pm/state';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DragContextMenu } from './index';
import { createTablePlugin } from '@features/editor/extensions/table/table-plugin';
import { MenuPinExtension } from '@features/editor/extensions/menu-pin/menu-pin';

const editors: { editor: Editor; element: HTMLElement }[] = [];
let container: HTMLDivElement;
let root: Root;
const reactActEnvironment = globalThis as typeof globalThis & {
  IS_REACT_ACT_ENVIRONMENT?: boolean;
};

const FIXED_RECT = new DOMRect(0, 0, 800, 600);

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

function headerCell(text: string) {
  return { type: 'tableHeader', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
}

function bodyCell(text: string) {
  return { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] };
}

const content = {
  type: 'doc',
  content: [{
    type: 'table',
    content: [
      { type: 'tableRow', content: [headerCell('a'), headerCell('b')] },
      { type: 'tableRow', content: [bodyCell('1'), bodyCell('2')] },
    ],
  }],
};

function createEditor() {
  const element = document.createElement('div');
  const scroller = document.createElement('div');
  scroller.className = 'editor-content';
  scroller.appendChild(element);
  // 挂到 body: React 18 createRoot 渲染时会清空 container 的既有子节点。
  document.body.appendChild(scroller);
  container.appendChild(document.createElement('div'));
  const editor = new Editor({
    element,
    extensions: [StarterKit, createTablePlugin(), MenuPinExtension],
    content,
  });
  editors.push({ editor, element: scroller });
  return editor;
}

function menuElement(): HTMLDivElement | null {
  return document.body.querySelector<HTMLDivElement>('[role="menu"][aria-label="Block actions"]');
}

function menuButton(label: string): HTMLButtonElement {
  const menu = menuElement();
  const button = [...(menu?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
    .find(candidate => candidate.textContent === label);
  expect(button, `Expected menu button ${label}`).toBeTruthy();
  return button!;
}

async function tapHandle() {
  const handle = document.querySelector<HTMLElement>('.drag-context-menu-handle');
  expect(handle, 'drag handle should be rendered').toBeTruthy();
  const rect = FIXED_RECT;
  await act(async () => {
    handle!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: rect.left, clientY: rect.top }));
    handle!.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 1, clientX: rect.left, clientY: rect.top }));
  });
}

function firstRowCellType(editor: Editor): string {
  return editor.state.doc.firstChild!.firstChild!.firstChild!.type.name;
}

beforeEach(() => {
  reactActEnvironment.IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => FIXED_RECT);
  vi.spyOn(Element.prototype, 'setPointerCapture').mockImplementation(() => {});
  vi.spyOn(Element.prototype, 'releasePointerCapture').mockImplementation(() => {});
  vi.spyOn(Element.prototype, 'hasPointerCapture').mockReturnValue(false);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  editors.splice(0).forEach(({ editor, element }) => {
    editor.destroy();
    element.remove();
  });
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  reactActEnvironment.IS_REACT_ACT_ENVIRONMENT = false;
});

describe('table drag-context menu header toggles', () => {
  it('keeps the menu open so header row and column can be toggled repeatedly', async () => {
    const editor = createEditor();
    await act(async () => {
      root.render(<DragContextMenu editor={editor} />);
    });
    // 光标进入表格第一个单元格, 让 handle 锚定表格块。
    await act(async () => {
      const $pos = editor.state.doc.resolve(2);
      editor.view.dispatch(editor.view.state.tr.setSelection(TextSelection.near($pos)));
    });
    await act(async () => {});
    expect(firstRowCellType(editor)).toBe('tableHeader');

    await tapHandle();
    expect(menuElement(), 'menu should open').toBeTruthy();

    // 第一次点击: 关闭标题行, 菜单保持打开。
    await act(async () => { menuButton('标题行').click(); });
    expect(firstRowCellType(editor)).toBe('tableCell');
    expect(menuElement(), 'menu should stay open after toggling header row off').toBeTruthy();
    // 关键回归点: 切换命令不能把焦点抢回编辑器 — 否则下一次点击菜单项会让
    // 编辑器 blur, blur 处理器直接把弹窗关掉 (用户看到的"第二次就关闭")。
    expect(menuElement()!.contains(document.activeElement), 'focus must stay inside the menu').toBe(true);
    expect(editor.view.hasFocus(), 'toggle must not steal editor focus').toBe(false);

    // 第二次点击: 重新开启标题行, 菜单仍然打开。
    await act(async () => { menuButton('标题行').click(); });
    expect(firstRowCellType(editor)).toBe('tableHeader');
    expect(menuElement(), 'menu should stay open after toggling header row on').toBeTruthy();
    expect(editor.view.hasFocus(), 'toggle must not steal editor focus again').toBe(false);

    // 标题列同样反复切换。列开关作用于标题行之下的单元格 (第 0 行归标题行)。
    await act(async () => { menuButton('标题列').click(); });
    expect(editor.state.doc.firstChild!.child(1)!.child(0).type.name).toBe('tableHeader');
    expect(menuElement(), 'menu should stay open after toggling header column off').toBeTruthy();
    await act(async () => { menuButton('标题列').click(); });
    expect(editor.state.doc.firstChild!.child(1)!.child(0).type.name).toBe('tableCell');
    expect(menuElement(), 'menu should stay open after toggling header column on').toBeTruthy();

    // 模拟真实浏览器: 编辑器有焦点时按下菜单项, 浏览器会把焦点移走并触发
    // blur — 菜单内部交互必须用 ignoreBlur 挡住这次 blur, 弹窗不能关。
    await act(async () => { editor.view.focus(); });
    expect(editor.view.hasFocus(), 'editor should be focused for this scenario').toBe(true);
    const guardButton = menuButton('标题行');
    guardButton.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }));
    await act(async () => {
      editor.view.dom.dispatchEvent(new FocusEvent('blur'));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(menuElement(), 'blur caused by pressing inside the menu must not close it').toBeTruthy();

    // 开关动作后的布局性 scroll (scroll anchoring / 表格内部滚动条) 在屏蔽
    // 窗口内不应关闭弹窗; 窗口过后用户滚动仍正常关闭。
    const scroller = document.querySelector<HTMLElement>('.editor-content')!;
    expect(scroller, 'editor scroll container should exist').toBeTruthy();
    await act(async () => { scroller.dispatchEvent(new Event('scroll')); });
    expect(menuElement(), 'layout scroll right after a keepOpen toggle must not close the menu').toBeTruthy();
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 1_000);
    await act(async () => { scroller.dispatchEvent(new Event('scroll')); });
    nowSpy.mockRestore();
    expect(menuElement(), 'user scroll after the guard window should close the menu').toBeNull();
  });
});
