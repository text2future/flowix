import type { Editor } from '@tiptap/core';
import { useMemo, useSyncExternalStore } from 'react';

// Table selectors return a boolean, null, or a flat object of primitive values.
function equalSelection<T>(left: T, right: T): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key =>
    Object.is((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]));
}

/** Subscribe to table state without rerendering for unrelated transactions. */
export function useTableEditorState<T>(editor: Editor, selector: (editor: Editor) => T): T {
  const store = useMemo(() => {
    let state = editor.state;
    let editable = editor.isEditable;
    let destroyed = editor.isDestroyed;
    let selected = selector(editor);
    const getSnapshot = () => {
      const nextState = editor.state;
      const nextEditable = editor.isEditable;
      const nextDestroyed = editor.isDestroyed;
      if (state !== nextState || editable !== nextEditable || destroyed !== nextDestroyed) {
        state = nextState;
        editable = nextEditable;
        destroyed = nextDestroyed;
        const next = selector(editor);
        if (!equalSelection(selected, next)) selected = next;
      }
      return selected;
    };
    const subscribe = (notify: () => void) => {
      editor.on('transaction', notify);
      // setEditable emits update without dispatching a transaction.
      editor.on('update', notify);
      return () => {
        editor.off('transaction', notify);
        editor.off('update', notify);
      };
    };
    return { getSnapshot, subscribe };
  }, [editor, selector]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}
