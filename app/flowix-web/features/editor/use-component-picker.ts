import { useCallback, useState } from 'react';
import type { Editor } from '@tiptap/core';

import { translate } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { getCurrentAppLanguage } from '@features/preferences/public/runtime-api';
import type { NotebookCustomComponent } from '@features/editor/public/custom-component-api';
import type { DocumentResourceContext } from '@/lib/document-resource-context';
import type { SharedRef } from './editor-resident-runtime';

export interface ComponentPickerRequest {
  editor: Editor;
  notebookId: string;
  notebookPath: string;
}

export interface ComponentPicker {
  request: ComponentPickerRequest | null;
  open: (editor: Editor) => void;
  insertPicked: (component: NotebookCustomComponent) => boolean;
  close: () => void;
}

/**
 * The slash menu's "custom component" flow.
 *
 * Two invariants live here:
 *
 * - The picker only makes sense inside a notebook, so opening without one reports
 *   it instead of showing an empty dialog.
 * - The dialog belongs to the current mount, but a resident editor's `SlashMenu`
 *   captures `open` once at construction. Hence the `openRef` hand-off: the
 *   newest mount wins, and a stale mount's dialog can never insert into an editor
 *   it no longer owns (checked by identity plus notebook at insert time).
 */
export function useComponentPicker({
  editorRef,
  openRef,
  getAttachmentContext,
}: {
  editorRef: SharedRef<Editor | null>;
  openRef: SharedRef<((editor: Editor) => void) | null>;
  /** 稳定 getter，理由同 `useExternalContentApplication`。 */
  getAttachmentContext: () => DocumentResourceContext;
}): ComponentPicker {
  const [request, setRequest] = useState<ComponentPickerRequest | null>(null);

  const open = useCallback((editor: Editor) => {
    const { notebookId, rootPath } = getAttachmentContext();
    if (!notebookId || !rootPath) {
      toast.error(translate(getCurrentAppLanguage(), 'editor.slash.componentRequiresNotebook'));
      return;
    }
    setRequest({ editor, notebookId, notebookPath: rootPath });
  }, [getAttachmentContext]);
  openRef.current = open;

  const insertPicked = useCallback((component: NotebookCustomComponent): boolean => {
    if (!request || request.editor !== editorRef.current) return false;
    if (request.editor.isDestroyed || !request.editor.isEditable) return false;
    if (getAttachmentContext().notebookId !== request.notebookId) return false;
    return request.editor.chain().focus().insertCustomComponent(component).run();
  }, [editorRef, getAttachmentContext, request]);

  const close = useCallback(() => setRequest(null), []);

  return { request, open, insertPicked, close };
}
