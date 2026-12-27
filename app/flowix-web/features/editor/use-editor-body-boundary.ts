import { useCallback, type MouseEvent as ReactMouseEvent } from 'react';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

import { isImeKeyboardEvent } from '@/lib/input-method';
import { pasteClipboardSnapshot } from '@features/editor/extensions/paste-rules';
import type { ClipboardSnapshot } from '@features/editor/extensions/paste-rules/clipboard';
import type { createEnterScrollController } from './enter-scroll';
import type { SharedRef } from './editor-resident-runtime';
import {
  createEmptyParagraph,
  getEditableBodyStart,
  isBlankEditorDocument,
} from './editor-body-navigation';
import { focusTerminalBlockGap } from './extensions/block-gap-cursor/block-gap-cursor';
import { isSlashMenuOpen } from './extensions/slash-menu/slash-menu';

/**
 * The title/body boundary.
 *
 * A note is a frontmatter block, a title block, then the body. ProseMirror has no
 * concept of "body", so every key that can cross the boundary is intercepted
 * here rather than in a plugin:
 *
 * - `Enter` at the end of the title promotes it to the document title (handled by
 *   the host through `onAppendToTitle`) and leaves the caret at the new body start.
 * - `Backspace` at the body start pulls the first body block back into the title,
 *   deleting it only if the host accepts.
 * - `ArrowLeft` / `ArrowUp` at the body start move focus to the title input, which
 *   lives outside ProseMirror.
 * - A blank document needs its first paragraph created on demand, because a click
 *   below the empty paragraph can yield no selection in WebKit/WebView.
 *
 * Extracted from `markdown-editor.tsx` so that component can stay "orchestration
 * + mounting". Every ref read is live: with a resident editor the boundary
 * helpers outlive a single React mount. All returned callbacks are stable so the
 * editor's `editorProps` can capture them once at construction.
 */
export interface EditorBodyBoundaryOptions {
  editorRef: SharedRef<Editor | null>;
  editableRef: SharedRef<boolean>;
  editorMountRef: SharedRef<HTMLDivElement | null>;
  scrollElementRef: SharedRef<HTMLDivElement | null>;
  enterScrollRef: SharedRef<ReturnType<typeof createEnterScrollController> | null>;
  onFocusTitleRef: SharedRef<(() => void) | undefined>;
  onAppendToTitleRef: SharedRef<((title: string) => void | boolean | Promise<boolean>) | undefined>;
  getCurrentAttachmentOwnerPath: () => string | undefined;
  findScrollable: (element: Element) => HTMLElement | null;
}

export interface EditorBodyBoundary {
  focusBodyStart: () => void;
  handleEditorSurfaceMouseDown: (event: ReactMouseEvent<HTMLDivElement>) => void;
  moveTitleToBody: (trailingContent: string) => void;
  pasteToBody: (snapshot: ClipboardSnapshot) => boolean;
  handleBodyBoundaryKeyDown: (view: EditorView, event: KeyboardEvent) => boolean;
}

export function useEditorBodyBoundary({
  editorRef,
  editableRef,
  editorMountRef,
  scrollElementRef,
  enterScrollRef,
  onFocusTitleRef,
  onAppendToTitleRef,
  getCurrentAttachmentOwnerPath,
  findScrollable,
}: EditorBodyBoundaryOptions): EditorBodyBoundary {
  const focusBodyStart = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) return;
    // A metadata-only note has no text position until its body is created.
    const { block, position } = getEditableBodyStart(editor);
    if (!block && editor.isEditable) {
      editor.view.dispatch(editor.state.tr.insert(position, createEmptyParagraph(editor)));
    }
    // The frontmatter protection plugin corrects `focus('start')` to the
    // first editable position when a tags/property row is present.
    editor.commands.focus('start');
  }, [editorRef]);

  const handleEditorSurfaceMouseDown = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !editableRef.current) return;

    const editor = editorRef.current;
    const editorMount = editorMountRef.current;
    if (!editor || editor.isDestroyed || !editorMount) return;
    if (focusTerminalBlockGap(editor.view, event.nativeEvent)) return;
    if (!isBlankEditorDocument(editor)) {
      return;
    }

    // ProseMirror owns clicks on its descendants and can place the caret from
    // the pointer coordinates. For a blank document, handle the whole editor
    // surface explicitly because a click below the empty paragraph can still
    // produce no selection in WebKit/WebView.
    const target = event.target;
    if (target !== event.currentTarget && !(target instanceof Node && editorMount.contains(target))) {
      return;
    }

    focusBodyStart();
    event.preventDefault();
  }, [editableRef, editorMountRef, editorRef, focusBodyStart]);

  const moveTitleToBody = useCallback((trailingContent: string) => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed || !editor.isEditable) return;

    const { position } = getEditableBodyStart(editor);
    const text = trailingContent.trim().length > 0 ? trailingContent : undefined;
    const tr = editor.state.tr.insert(position, createEmptyParagraph(editor, text));
    // The moved title tail is the existing content at the new body start;
    // keep the caret before it so typing continues at the split point.
    const cursorPosition = position + 1;
    tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPosition), 1));
    tr.scrollIntoView();
    editor.view.dispatch(tr);
    editor.view.focus();
  }, [editorRef]);

  const pasteToBody = useCallback((snapshot: ClipboardSnapshot): boolean => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed || !editor.isEditable) return false;

    const { block, position } = getEditableBodyStart(editor);
    if (!block) {
      const tr = editor.state.tr
        .insert(position, createEmptyParagraph(editor))
        .setMeta('addToHistory', false);
      tr.setSelection(TextSelection.near(tr.doc.resolve(position + 1), 1));
      editor.view.dispatch(tr);
    } else {
      const selection = TextSelection.near(
        editor.state.doc.resolve(Math.min(position + 1, editor.state.doc.content.size)),
        1,
      );
      editor.view.dispatch(editor.state.tr.setSelection(selection));
    }

    return pasteClipboardSnapshot(editor, snapshot, getCurrentAttachmentOwnerPath());
  }, [editorRef, getCurrentAttachmentOwnerPath]);

  const handleBackspaceAtBodyStart = useCallback((): boolean => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed || !editor.isEditable) return false;

    const { block, blockIndex, position } = getEditableBodyStart(editor);
    const { selection } = editor.state;
    if (
      !block
      || !selection.empty
      || !selection.$from.parent.isTextblock
      || selection.from !== position + 1
      || (block.type.name !== 'paragraph' && block.type.name !== 'heading')
    ) {
      return false;
    }

    const title = block.textContent.trim();
    if (!title) {
      // An empty paragraph created by title-Enter is still part of the
      // title/body boundary. Backspace should cross that boundary instead of
      // being swallowed by the default paragraph handler.
      if (blockIndex < editor.state.doc.childCount - 1) {
        const tr = editor.state.tr.delete(position, position + block.nodeSize);
        tr.scrollIntoView();
        editor.view.dispatch(tr);
      }
      onFocusTitleRef.current?.();
      return true;
    }

    const removeMergedBodyBlock = () => {
      if (editor.isDestroyed) return;
      const currentBlock = editor.state.doc.nodeAt(position);
      // The async external-file rename may finish after another transaction.
      // Only remove the exact block that was offered to the title.
      if (
        !currentBlock
        || currentBlock.type !== block.type
        || currentBlock.textContent.trim() !== title
      ) return;
      const tr = blockIndex === editor.state.doc.childCount - 1
        ? editor.state.tr.replaceWith(
            position,
            position + currentBlock.nodeSize,
            createEmptyParagraph(editor),
          )
        : editor.state.tr.delete(position, position + currentBlock.nodeSize);
      tr.scrollIntoView();
      editor.view.dispatch(tr);
    };

    const appendResult = onAppendToTitleRef.current?.(title);
    if (appendResult instanceof Promise) {
      void appendResult.then((accepted) => {
        if (accepted) removeMergedBodyBlock();
      }, () => undefined);
      return true;
    }
    if (appendResult === false) return true;
    removeMergedBodyBlock();
    return true;
  }, [editorRef, onAppendToTitleRef, onFocusTitleRef]);

  const handleBodyBoundaryKeyDown = useCallback((view: EditorView, event: KeyboardEvent): boolean => {
    if (isSlashMenuOpen(view)) return false;
    if (isImeKeyboardEvent(event) || event.altKey || event.ctrlKey || event.metaKey) return false;

    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) return false;

    const { selection } = editor.state;
    if (!(selection instanceof TextSelection) || !selection.empty) return false;

    if ((event.key === 'ArrowUp' || event.key === 'ArrowLeft')
      && selection.from === getEditableBodyStart(editor).position + 1) {
      event.preventDefault();
      onFocusTitleRef.current?.();
      return true;
    }

    // Boundary navigation remains available in a read-only host. Only
    // mutations (such as promoting the first body line) require the
    // current editable state.
    if (!editableRef.current) return false;

    if (event.key === 'Enter') {
      const scroller = scrollElementRef.current ? findScrollable(scrollElementRef.current) : null;
      if (scroller) enterScrollRef.current?.schedule(view, scroller);
    }

    if (event.key === 'Backspace' && handleBackspaceAtBodyStart()) {
      event.preventDefault();
      return true;
    }

    return false;
  }, [
    editableRef,
    editorRef,
    enterScrollRef,
    findScrollable,
    handleBackspaceAtBodyStart,
    onFocusTitleRef,
    scrollElementRef,
  ]);

  return {
    focusBodyStart,
    handleEditorSurfaceMouseDown,
    moveTitleToBody,
    pasteToBody,
    handleBodyBoundaryKeyDown,
  };
}
