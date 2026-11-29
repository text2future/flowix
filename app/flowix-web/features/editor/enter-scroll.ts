import type { EditorView } from '@tiptap/pm/view';

// The CSS variable also reserves enough space at the end of the document.
const DEFAULT_SCROLL_LINES = 8;

export function createEnterScrollController() {
  let frame: number | null = null;

  function cancel() {
    if (frame !== null) cancelAnimationFrame(frame);
    frame = null;
  }

  function schedule(view: EditorView, scroller: HTMLElement) {
    cancel();
    const doc = view.state.doc;
    const startScroll = scroller.scrollTop;
    const startCaret = view.coordsAtPos(view.state.selection.head);

    frame = requestAnimationFrame(() => {
      frame = null;
      if (view.isDestroyed || view.state.doc === doc || !view.hasFocus()) return;

      const caret = view.coordsAtPos(view.state.selection.head);
      const style = window.getComputedStyle(view.dom);
      const lineHeight = parseFloat(style.lineHeight) || Math.max(1, startCaret.bottom - startCaret.top);
      const movement = caret.top - startCaret.top + scroller.scrollTop - startScroll;
      if (movement <= 0) return;

      const bottom = scroller.getBoundingClientRect().bottom;
      if (caret.bottom <= bottom - lineHeight) return;

      const scrollLines = parseFloat(window.getComputedStyle(scroller).getPropertyValue('--editor-enter-scroll-lines')) || DEFAULT_SCROLL_LINES;
      const alreadyScrolled = Math.max(0, scroller.scrollTop - startScroll);
      scroller.scrollTop += Math.max(0, lineHeight * scrollLines - alreadyScrolled);
    });
  }

  return { schedule, cancel };
}
