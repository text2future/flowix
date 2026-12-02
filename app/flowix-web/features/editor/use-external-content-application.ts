import { useCallback } from 'react';
import type { Editor } from '@tiptap/core';

import { REPLACE_PROTECTED_COMMENTS_META } from '@features/editor/extensions/protected-comment/protected-comment';
import { perfMark } from '@/lib/perf-probe';
import { findScrollable } from '@/lib/scrollable';
import { serializeEditorMarkdown } from './markdown-editor-extensions';
import { normalizeTaskItemPlaceholders, resetEditorHistory } from './editor-document-reset';
import type { DocumentResourceContext } from '@/lib/document-resource-context';
import { removeEmbeddedAgentCards } from './remove-embedded-agent-cards';
import type { SharedRef } from './editor-resident-runtime';

/**
 * Apply content that originated outside the editor (file reload, external rename,
 * host-driven replacement).
 *
 * Three things make this more than `setContent`:
 *
 * 1. **Idempotence.** A debounced local edit may not have reached `contentRef`
 *    yet, while ProseMirror already holds the same markdown. Comparing serialized
 *    forms first avoids a `setContent` that would wipe undo history and make the
 *    user's own paste non-undoable.
 * 2. **History ownership.** `addToHistory: false` plus `resetEditorHistory` keeps
 *    an external replacement from becoming an undoable step.
 * 3. **Viewport and selection.** `setContent` collapses the document; the caret
 *    and scroll offsets are restored afterwards, clamped to the new doc size.
 */
export interface ExternalContentApplicationOptions {
  editorRef: SharedRef<Editor | null>;
  contentRef: SharedRef<string>;
  scrollElementRef: SharedRef<HTMLDivElement | null>;
  isApplyingExternalContentRef: SharedRef<boolean>;
  pendingSerializeDirtyRef: SharedRef<boolean>;
  clearSerializeTimer: () => void;
  /**
   * 必须是稳定引用（如 `useDocumentAttachmentContext` 返回的 getter）。
   * 这里每渲染都换一个新函数的话，下面的 `useCallback` 每次都会重建，
   * 而挂载 effect 依赖这个回调 —— 编辑器会被反复 destroy/重建。
   */
  getAttachmentContext: () => DocumentResourceContext;
  getDocumentPath: () => string | undefined;
  persistNormalizedContent: (value: string) => void;
  logEditorPerf: (label: string, startedAt: number, meta?: Record<string, unknown>) => void;
}

export function useExternalContentApplication({
  editorRef,
  contentRef,
  scrollElementRef,
  isApplyingExternalContentRef,
  pendingSerializeDirtyRef,
  clearSerializeTimer,
  getAttachmentContext,
  getDocumentPath,
  persistNormalizedContent,
  logEditorPerf,
}: ExternalContentApplicationOptions): (nextContent: string) => void {
  return useCallback((nextContent: string) => {
    const startedAt = performance.now();
    const editor = editorRef.current;
    if (!editor || nextContent === contentRef.current) {
      return;
    }

    const normalizedContent = removeEmbeddedAgentCards(
      nextContent,
      getAttachmentContext().notebookId ?? null,
      persistNormalizedContent,
    );
    const currentEditorContent = serializeEditorMarkdown(editor, getDocumentPath());
    if (normalizedContent === currentEditorContent) {
      contentRef.current = normalizedContent;
      return;
    }

    clearSerializeTimer();
    pendingSerializeDirtyRef.current = false;

    const selection = editor.state.selection;
    const scrollEl = scrollElementRef.current ? findScrollable(scrollElementRef.current) : null;
    const scrollTop = scrollEl?.scrollTop ?? 0;
    const scrollLeft = scrollEl?.scrollLeft ?? 0;

    contentRef.current = normalizedContent;
    isApplyingExternalContentRef.current = true;
    try {
      editor
        .chain()
        .setMeta(REPLACE_PROTECTED_COMMENTS_META, true)
        .setMeta('addToHistory', false)
        .setContent(normalizedContent, { contentType: 'markdown', emitUpdate: false })
        .run();
      normalizeTaskItemPlaceholders(editor, normalizedContent);
      resetEditorHistory(editor);
    } finally {
      isApplyingExternalContentRef.current = false;
    }
    logEditorPerf('MarkdownEditor:setContent', startedAt, {
      nextChars: normalizedContent.length,
    });
    perfMark('editor-apply-external-ms', performance.now() - startedAt, {
      chars: nextContent.length,
    });

    const docSize = editor.state.doc.content.size;
    editor.commands.setTextSelection({
      from: Math.min(selection.from, docSize),
      to: Math.min(selection.to, docSize),
    });
    if (scrollEl) {
      scrollEl.scrollTop = scrollTop;
      scrollEl.scrollLeft = scrollLeft;
      // 同步恢复后，重建 DOM 的异步内容（图片、字体、代码高亮）仍可能改变
      // 上方高度，使恢复值失配。以光标位置为锚点，延迟两帧校正漂移
      // （与 editor-view-recovery 的两帧策略一致），把光标钉在恢复时的视口位置。
      const anchorPos = editor.state.selection.from;
      let anchorTop: number;
      try {
        anchorTop = editor.view.coordsAtPos(anchorPos).top;
      } catch {
        anchorTop = NaN;
      }
      const reanchorCaret = () => {
        if (editor.isDestroyed || !Number.isFinite(anchorTop)) return;
        try {
          // anchorTop 是固定的钉住目标：校正 scrollTop 后光标视口位置会
          // 回到 anchorTop，不能把锚点更新为校正前的测量值，否则下一帧
          // 会测出反向漂移并来回滚动。
          const caretTop = editor.view.coordsAtPos(anchorPos).top;
          const drift = caretTop - anchorTop;
          if (Math.abs(drift) >= 1) {
            scrollEl.scrollTop += drift;
          }
        } catch {
          // 光标位置可能已失效（文档被再次替换），跳过本次校正。
        }
      };
      requestAnimationFrame(() => {
        reanchorCaret();
        requestAnimationFrame(reanchorCaret);
      });
    }
  }, [
    clearSerializeTimer,
    contentRef,
    editorRef,
    getAttachmentContext,
    getDocumentPath,
    isApplyingExternalContentRef,
    logEditorPerf,
    pendingSerializeDirtyRef,
    persistNormalizedContent,
    scrollElementRef,
  ]);
}
