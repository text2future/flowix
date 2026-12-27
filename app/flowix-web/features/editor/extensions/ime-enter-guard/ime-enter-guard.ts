import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { isImeKeyboardEvent } from '@/lib/input-method';

const GUARDED_KEYS: ReadonlySet<string> = new Set(['Enter', 'Backspace']);

/**
 * Keep IME-owned keys away from editor keymaps without cancelling the IME's
 * native default action.
 *
 * WebKit can dispatch the confirming Enter, or the Backspace that clears the
 * last composing character, after compositionend in the same event turn, with
 * neither isComposing nor keyCode 229. Reaching editor keymaps re-applies the
 * key: for example Backspace at the body start also crosses into the title
 * after the IME has already cleared its text.
 */
export const ImeEnterGuard = Extension.create({
  name: 'imeEnterGuard',
  addProseMirrorPlugins() {
    return [new Plugin({
      view(view) {
        let composing = false;
        let justEnded = false;
        let resetTimer: ReturnType<typeof setTimeout> | undefined;
        const belongsToEditor = (event: Event) => event.target === view.dom;
        const start = (event: Event) => {
          if (!belongsToEditor(event)) return;
          clearTimeout(resetTimer);
          justEnded = false;
          composing = true;
        };
        const end = (event: Event) => {
          if (!belongsToEditor(event)) return;
          composing = false;
          // WebKit can dispatch the key that ends composition after
          // compositionend in the same event turn, with neither flag.
          justEnded = true;
          clearTimeout(resetTimer);
          resetTimer = setTimeout(() => { justEnded = false; }, 0);
        };
        const keydown = (event: KeyboardEvent) => {
          if (!belongsToEditor(event) || !GUARDED_KEYS.has(event.key)) return;
          if (isImeKeyboardEvent(event, composing)) {
            justEnded = false;
            event.stopImmediatePropagation();
          } else if (justEnded) {
            justEnded = false;
            event.preventDefault();
            event.stopImmediatePropagation();
          }
        };
        view.dom.addEventListener('compositionstart', start, true);
        view.dom.addEventListener('compositionend', end, true);
        view.dom.addEventListener('keydown', keydown, true);
        return { destroy() {
          clearTimeout(resetTimer);
          view.dom.removeEventListener('compositionstart', start, true);
          view.dom.removeEventListener('compositionend', end, true);
          view.dom.removeEventListener('keydown', keydown, true);
        } };
      },
    })];
  },
});
