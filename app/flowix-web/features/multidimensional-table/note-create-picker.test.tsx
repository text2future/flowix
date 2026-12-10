import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NoteCreatePicker } from './note-create-picker';

let root: Root | null = null;
let mountedContainer: HTMLDivElement | null = null;
afterEach(() => { act(() => root?.unmount()); root = null; mountedContainer?.remove(); mountedContainer = null; vi.restoreAllMocks(); });

function render(value = '', showCreateButton = true) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  mountedContainer = container;
  root = createRoot(container);
  const onCreate = vi.fn();
  const onCancel = vi.fn();
  act(() => root?.render(<NoteCreatePicker value={value} onChange={vi.fn()}
    showCreateButton={showCreateButton} onCreate={onCreate} onCancel={onCancel} />));
  return { container, textarea: container.querySelector('textarea')!, onCreate, onCancel };
}

describe('database note title editor', () => {
  it('edits a title without offering note search or selection', () => {
    const view = render();
    expect(view.textarea.placeholder).toBe('笔记名称');
    expect(view.container.querySelector('input[type="search"]')).toBeNull();
    expect(view.container.querySelector('[role="listbox"]')).toBeNull();
    expect(view.container.querySelector('[role="option"]')).toBeNull();
  });

  it('creates with Enter, preserves Shift+Enter, and cancels without creating', () => {
    const view = render('新名称');
    const newline = new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, bubbles: true, cancelable: true });
    act(() => view.textarea.dispatchEvent(newline));
    expect(newline.defaultPrevented).toBe(false);
    expect(view.onCreate).not.toHaveBeenCalled();

    act(() => view.textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    expect(view.onCreate).toHaveBeenCalledOnce();
    act(() => view.textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
    expect(view.onCancel).toHaveBeenCalledOnce();
    expect(view.onCreate).toHaveBeenCalledOnce();
  });

  it('omits the inline create button when the parent owns the action', () => {
    const view = render('新名称', false);
    expect(view.container.querySelector('button[aria-label="创建笔记"]')).toBeNull();
  });
});
