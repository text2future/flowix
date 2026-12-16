import { useCallback, useLayoutEffect, useRef } from 'react';

const SCROLL_IDLE_MS = 150;
const SCROLL_TIMEOUT_MS = 2000;

/** Keep a virtual row or card mounted while its scroll containers are moving. */
export function useRecordRevealScroll(recordId: string | undefined) {
  const activeScroll = useRef<{ target: HTMLElement; cancel: () => void } | null>(null);

  useLayoutEffect(() => () => {
    activeScroll.current?.cancel();
    activeScroll.current = null;
  }, [recordId]);

  return useCallback((target: HTMLElement, onSettled?: () => void, tableScrollRoot?: HTMLElement | null) => {
    if (activeScroll.current?.target === target) return;
    activeScroll.current?.cancel();

    const scroll = (behavior: ScrollBehavior) => {
      if (tableScrollRoot?.scrollTo) {
        const row = target.getBoundingClientRect();
        const viewport = tableScrollRoot.getBoundingClientRect();
        const offset = row.top - viewport.top - tableScrollRoot.clientTop
          + (row.height - tableScrollRoot.clientHeight) / 2;
        tableScrollRoot.scrollTo({ top: tableScrollRoot.scrollTop + offset, left: 0, behavior });
      } else {
        target.scrollIntoView?.({ behavior, block: 'center', inline: 'nearest' });
      }
    };
    if ((!tableScrollRoot?.scrollTo && !target.scrollIntoView) || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      scroll('instant');
      onSettled?.();
      return;
    }

    let idleTimer: number;
    const cancel = () => {
      window.clearTimeout(idleTimer);
      window.clearTimeout(deadline);
      window.removeEventListener('scroll', handleScroll, true);
    };
    const settle = () => {
      cancel();
      activeScroll.current = null;
      onSettled?.();
    };
    const handleScroll = (event: Event) => {
      if (!(event.target instanceof Node) || !event.target.contains(target)) return;
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(settle, SCROLL_IDLE_MS);
    };

    const deadline = window.setTimeout(settle, SCROLL_TIMEOUT_MS);
    activeScroll.current = { target, cancel };
    window.addEventListener('scroll', handleScroll, { capture: true, passive: true });
    idleTimer = window.setTimeout(settle, SCROLL_IDLE_MS);
    scroll('smooth');
  }, []);
}
