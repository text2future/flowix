import type { Editor } from '@tiptap/core';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { markDocumentOpenTrace } from '@/lib/document-open-perf';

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
 * Reports the second-paint frame of a freshly mounted document to the
 * open-trace timeline. Kept out of the editor component: it only observes the
 * commit, it never feeds back into editor lifecycle.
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
    const firstFrame = scheduleFrame(() => {
      secondFrame = scheduleFrame(() => {
        markDocumentOpenTrace(transitionId, 'editor:first-visible-frame', { domNodes: countDomNodes() });
      });
    });

    return () => {
      cancelFrame(firstFrame);
      if (secondFrame) cancelFrame(secondFrame);
    };
  }, [editor, transitionId, mountRef]);
}
