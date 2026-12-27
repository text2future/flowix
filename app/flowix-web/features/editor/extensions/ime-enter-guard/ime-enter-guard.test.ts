import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it, vi } from 'vitest';
import { ImeEnterGuard } from './ime-enter-guard';

describe('IME Enter guard', () => {
  it('preserves candidate confirmation while allowing a subsequent normal Enter', () => {
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({ element, extensions: [StarterKit, ImeEnterGuard], content: '<p>中文</p>' });
    const dom = editor.view.dom;
    editor.commands.focus('end');
    dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    dom.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);
    expect(editor.getHTML()).toBe('<p>中文</p>');
    dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    const webkitEnter = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 229, bubbles: true, cancelable: true });
    dom.dispatchEvent(webkitEnter);
    expect(webkitEnter.defaultPrevented).toBe(false);
    expect(editor.getHTML()).toBe('<p>中文</p>');
    dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(editor.getHTML()).toBe('<p>中文</p><p></p>');
    editor.destroy();
    element.remove();
  });

  it('blocks a same-turn Enter after compositionend, but permits later Enter', () => {
    vi.useFakeTimers();
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({ element, extensions: [StarterKit, ImeEnterGuard], content: '<p>中文</p>' });
    const dom = editor.view.dom;
    editor.commands.focus('end');
    dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    const enter = new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true });
    dom.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(editor.getHTML()).toBe('<p>中文</p>');
    dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    vi.advanceTimersByTime(0);
    dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
    expect(editor.getHTML()).toBe('<p>中文</p><p></p>');
    editor.destroy();
    element.remove();
    vi.useRealTimers();
  });

  it('keeps a composing Backspace away from keymaps without cancelling the IME', () => {
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({
      element,
      extensions: [StarterKit, ImeEnterGuard],
      content: '<p>第一行</p><p>第二行</p>',
    });
    const dom = editor.view.dom;
    const secondLineStart = editor.state.doc.child(0).nodeSize + 1;
    editor.commands.setTextSelection(secondLineStart);
    dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    const backspace = new KeyboardEvent('keydown', {
      key: 'Backspace',
      keyCode: 229,
      bubbles: true,
      cancelable: true,
    });
    dom.dispatchEvent(backspace);
    expect(backspace.defaultPrevented).toBe(false);
    expect(editor.getHTML()).toBe('<p>第一行</p><p>第二行</p>');
    editor.destroy();
    element.remove();
  });

  it('swallows a same-turn Backspace after compositionend, but permits later Backspace', () => {
    vi.useFakeTimers();
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({
      element,
      extensions: [StarterKit, ImeEnterGuard],
      content: '<p>第一行</p><p>第二行</p>',
    });
    const dom = editor.view.dom;
    const secondLineStart = editor.state.doc.child(0).nodeSize + 1;
    editor.commands.setTextSelection(secondLineStart);
    dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    const ghostBackspace = new KeyboardEvent('keydown', {
      key: 'Backspace',
      keyCode: 8,
      bubbles: true,
      cancelable: true,
    });
    dom.dispatchEvent(ghostBackspace);
    expect(ghostBackspace.defaultPrevented).toBe(true);
    expect(editor.getHTML()).toBe('<p>第一行</p><p>第二行</p>');

    dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    vi.advanceTimersByTime(0);
    dom.dispatchEvent(new KeyboardEvent('keydown', {
      key: 'Backspace',
      keyCode: 8,
      bubbles: true,
      cancelable: true,
    }));
    expect(editor.state.doc.childCount).toBe(1);
    editor.destroy();
    element.remove();
    vi.useRealTimers();
  });
});
