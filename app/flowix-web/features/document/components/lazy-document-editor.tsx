import { forwardRef, lazy, Suspense } from 'react';
import type { ComponentProps } from 'react';
import type { MarkdownEditorHandle } from '@features/editor/markdown-editor';
import { warmShikiWorker } from '@features/editor/public/shiki-warmup-api';
import { perfMark } from '@/lib/perf-probe';
import { NoteDocumentLoadingSkeleton } from '@shared/ui/note-document-loading-skeleton';

type DocumentEditorProps = ComponentProps<
  typeof import('@features/editor/markdown-editor').MarkdownEditor
>;

type MarkdownEditorModule = typeof import('@features/editor/markdown-editor');

/**
 * Who triggered the chunk download. The first caller wins and the duration is
 * reported through `__flowixPerf.dump()`; recording the trigger keeps a
 * preloaded chunk from looking like part of the next document open.
 */
type EditorChunkLoadSource = 'preload' | 'document-open';

let markdownEditorModulePromise: Promise<MarkdownEditorModule> | null = null;

function loadMarkdownEditor(source: EditorChunkLoadSource): Promise<MarkdownEditorModule> {
  if (!markdownEditorModulePromise) {
    const startedAt = performance.now();
    markdownEditorModulePromise = import('@features/editor/markdown-editor')
      .then((module) => {
        perfMark('document-editor:chunk-load', performance.now() - startedAt, { source });
        // Boot the highlighter engine here rather than at plugin mount: the
        // worker then spends its WASM instantiation concurrently with the
        // ProseMirror construction and React commit that follow, instead of
        // sitting serially between `constructor` and `dom-mount`.
        warmShikiWorker();
        return module;
      })
      .catch((error) => {
        markdownEditorModulePromise = null;
        throw error;
      });
  }
  return markdownEditorModulePromise;
}

/** Warm the editor chunk without mounting it; safe to call repeatedly. */
export function preloadDocumentEditor(
  source: EditorChunkLoadSource = 'document-open',
): void {
  void loadMarkdownEditor(source).catch(() => {
    // The lazy boundary will retry the import when the editor is rendered.
  });
}

const LazyMarkdownEditor = lazy(() =>
  loadMarkdownEditor('document-open').then((module) => ({
    default: module.MarkdownEditor,
  }))
);

export const LazyDocumentEditor = forwardRef<MarkdownEditorHandle, DocumentEditorProps>(function LazyDocumentEditor(props, ref) {
  return (
    // The surface drops its cover as soon as the body is applied, so a pending
    // chunk must paint the same note skeleton instead of a blank block.
    <Suspense fallback={<NoteDocumentLoadingSkeleton />}>
      <LazyMarkdownEditor {...props} ref={ref} />
    </Suspense>
  );
});
