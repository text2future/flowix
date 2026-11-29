import type { EditorView } from '@tiptap/pm/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEnterScrollController } from './enter-scroll';

describe('Enter scrolling', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('scrolls eight lines at the bottom, then waits until the caret reaches it again', () => {
    const callbacks = new Map<number, FrameRequestCallback>();
    let nextFrame = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callbacks.set(++nextFrame, callback);
      return nextFrame;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id));
    const flush = () => {
      const pending = [...callbacks.values()];
      callbacks.clear();
      pending.forEach(callback => callback(0));
    };

    const scroller = document.createElement('div');
    scroller.style.setProperty('--editor-enter-scroll-lines', '8');
    scroller.getBoundingClientRect = () => ({ bottom: 300 }) as DOMRect;
    const dom = document.createElement('div');
    dom.style.lineHeight = '20px';
    let caretTop = 260;
    const view = {
      dom,
      state: { doc: {}, selection: { head: 1 } },
      isDestroyed: false,
      hasFocus: () => true,
      coordsAtPos: () => ({ top: caretTop - scroller.scrollTop, bottom: caretTop + 20 - scroller.scrollTop }),
    } as unknown as EditorView;
    const controller = createEnterScrollController();
    const enter = () => {
      controller.schedule(view, scroller);
      (view.state as unknown as { doc: object }).doc = {};
      caretTop += 20;
      flush();
    };

    enter();
    expect(scroller.scrollTop).toBe(160);
    for (let i = 0; i < 7; i++) enter();
    expect(scroller.scrollTop).toBe(160);
    enter();
    expect(scroller.scrollTop).toBe(320);

    controller.schedule(view, scroller);
    controller.cancel();
    expect(callbacks.size).toBe(0);
  });

  it('does not scroll when Enter does not change the document', () => {
    let callback: FrameRequestCallback = () => {};
    vi.stubGlobal('requestAnimationFrame', (value: FrameRequestCallback) => { callback = value; return 1; });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const scroller = document.createElement('div');
    const view = {
      state: { doc: {}, selection: { head: 1 } },
      coordsAtPos: () => ({ top: 0, bottom: 20 }),
      hasFocus: () => true,
    } as unknown as EditorView;
    createEnterScrollController().schedule(view, scroller);
    callback(0);
    expect(scroller.scrollTop).toBe(0);
  });
});
