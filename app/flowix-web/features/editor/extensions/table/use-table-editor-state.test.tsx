import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it, vi } from 'vitest';
import { useTableEditorState } from './use-table-editor-state';

describe('table editor state subscription', () => {
  it('updates changed values, skips equal selections, and unsubscribes when switching editors', async () => {
    const first = new Editor({ extensions: [StarterKit], content: '<p>abc</p>' });
    const second = new Editor({ extensions: [StarterKit], content: '<p>xyz</p>' });
    const host = document.createElement('div');
    const root = createRoot(host);
    const render = vi.fn();
    const select = (editor: Editor) => ({ position: editor.state.selection.from, editable: editor.isEditable });
    function Viewer({ editor }: { editor: Editor }) {
      const value = useTableEditorState(editor, select);
      render(value);
      return <span>{value.position}:{String(value.editable)}</span>;
    }
    try {
      await act(async () => root.render(<Viewer editor={first} />));
      const initialRenders = render.mock.calls.length;
      await act(async () => first.view.dispatch(first.state.tr.setMeta('unrelated', true)));
      expect(render).toHaveBeenCalledTimes(initialRenders);
      await act(async () => { first.commands.setTextSelection(2); });
      expect(host.textContent).toBe('2:true');
      await act(async () => first.setEditable(false));
      expect(host.textContent).toBe('2:false');
      await act(async () => root.render(<Viewer editor={second} />));
      const afterSwitch = render.mock.calls.length;
      await act(async () => first.setEditable(true));
      expect(render).toHaveBeenCalledTimes(afterSwitch);
      await act(async () => second.setEditable(false));
      expect(host.textContent).toContain(':false');
      await act(async () => root.unmount());
      const afterUnmount = render.mock.calls.length;
      await act(async () => second.setEditable(true));
      expect(render).toHaveBeenCalledTimes(afterUnmount);
    } finally {
      first.destroy();
      second.destroy();
    }
  });
});
