import type { Editor } from '@tiptap/core';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { finishDocumentOpenTrace, markDocumentOpenTrace } from '@/lib/document-open-perf';

type FrameHandle = { kind: 'raf'; id: number } | { kind: 'timeout'; id: number };

function scheduleFrame(callback: (time: number) => void): FrameHandle {
  if (typeof requestAnimationFrame === 'function') {
    return { kind: 'raf', id: requestAnimationFrame(callback) };
  }
  return { kind: 'timeout', id: window.setTimeout(() => callback(performance.now()), 16) };
}

function cancelFrame(handle: FrameHandle): void {
  if (handle.kind === 'raf') {
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle.id);
    return;
  }
  window.clearTimeout(handle.id);
}

/**
 * Reports the first painted frame of a freshly mounted document to the
 * open-trace timeline. Kept out of the editor component: it only observes the
 * commit, it never feeds back into editor lifecycle.
 *
 * Two rAFs are load-bearing, and the number they produce is an upper bound:
 * - rAF #1 runs at the start of the frame that paints the committed DOM, i.e.
 *   *before* that frame's layout/paint → subtracting nothing, it undershoots.
 * - rAF #2 runs at the start of the following frame → it overshoots by at most
 *   one frame interval (≈16.7 ms at 60 Hz).
 * The real paint sits between the two, so the interval between the two
 * callbacks is recorded as `frameIntervalMs`: the true first-visible-frame is
 * `journey-total − (0..frameIntervalMs)`.
 *
 * `PerformanceObserver('paint')` cannot tighten this: Paint Timing only ever
 * emits `first-paint` / `first-contentful-paint`, once per document, and never
 * reports later paints.
 */
export function useFirstVisibleFrameTrace(
  editor: Editor | null,
  transitionId: number | null,
  mountRef: RefObject<HTMLElement | null>,
): void {
  const tracedTransitionRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (!editor || transitionId === null || tracedTransitionRef.current === transitionId) return;
    tracedTransitionRef.current = transitionId;

    const countDomNodes = () => mountRef.current?.querySelectorAll('*').length ?? 0;
    markDocumentOpenTrace(transitionId, 'editor:react-commit', { domNodes: countDomNodes() });

    let secondFrame: FrameHandle | null = null;
    const firstFrame = scheduleFrame((firstFrameAt) => {
      secondFrame = scheduleFrame((secondFrameAt) => {
        finishDocumentOpenTrace(transitionId, 'editor:first-visible-frame', {
          domNodes: countDomNodes(),
          frameIntervalMs: Math.round((secondFrameAt - firstFrameAt) * 10) / 10,
        });
      });
    });

    return () => {
      cancelFrame(firstFrame);
      if (secondFrame) cancelFrame(secondFrame);
    };
  }, [editor, transitionId, mountRef]);
}
