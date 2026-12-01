import { useCallback, useRef } from 'react';

import { createLogger } from '@/lib/logger';
import { markDocumentOpenTrace } from '@/lib/document-open-perf';
import type { SharedRef } from './editor-resident-runtime';

const editorPerfLogger = createLogger('perf:open-doc');

/**
 * Stage timing for document open.
 *
 * Two sinks on purpose: `perf:open-doc` is the log stream, and
 * `markDocumentOpenTrace` is the structured record `__flowixPerf.dump()` reads for
 * the `open-doc:*` buckets. Both need the same fields, so they are emitted
 * together — a stage measured twice would drift.
 *
 * The transition id is a navigation entry, not a render input: a resident editor
 * keeps logging against the transition that opened the current document, so it is
 * read through a ref that the current mount refreshes each render.
 */
export function useEditorPerfLogger(
  contentRef: SharedRef<string>,
  transitionId: number | null,
): (label: string, startedAt: number, meta?: Record<string, unknown>) => void {
  const transitionIdRef = useRef(transitionId);
  transitionIdRef.current = transitionId;

  return useCallback((label: string, startedAt: number, meta?: Record<string, unknown>) => {
    const elapsedMs = Math.round((performance.now() - startedAt) * 10) / 10;
    const contentChars = contentRef.current.length;
    editorPerfLogger.info(label, { elapsedMs, contentChars, ...meta });
    markDocumentOpenTrace(transitionIdRef.current, `editor:${label}`, {
      contentChars,
      stageElapsedMs: elapsedMs,
      ...meta,
    });
  }, [contentRef]);
}
