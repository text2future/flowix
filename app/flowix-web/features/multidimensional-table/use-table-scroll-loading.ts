import { useEffect, type RefObject } from 'react';

export function useTableScrollLoading({ enabled, viewportRoot = false, viewportElement = null, scrollerRef, sentinelRef, page, pageCount, onLoadMore }: {
  enabled: boolean;
  /** 记录区已不再是滚动容器：优先使用集合滚动根，否则回退到浏览器视口。 */
  viewportRoot?: boolean;
  /** Actual collection scroll root, when the records area participates in page scrolling. */
  viewportElement?: HTMLElement | null;
  scrollerRef: RefObject<HTMLDivElement | null>;
  sentinelRef: RefObject<HTMLDivElement | null>;
  page: number;
  pageCount: number;
  onLoadMore: () => void;
}) {
  useEffect(() => {
    const sentinel = sentinelRef.current;
    const scroller = scrollerRef.current;
    if (!enabled || page >= pageCount - 1 || !sentinel || (!scroller && !viewportRoot)) return;
    if (typeof IntersectionObserver === 'undefined') return;
    let requested = false;
    // Start a full viewport ahead so a fast scroll does not catch the next batch mounting.
    const root = viewportRoot ? viewportElement : scroller;
    const preloadDistance = Math.max(200, root ? root.clientHeight : window.innerHeight);
    const observer = new IntersectionObserver((entries) => {
      if (requested || !entries.some((entry) => entry.isIntersecting)) return;
      requested = true;
      observer.disconnect();
      onLoadMore();
    }, { root, rootMargin: `0px 0px ${preloadDistance}px 0px` });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [enabled, viewportRoot, viewportElement, scrollerRef, sentinelRef, page, pageCount, onLoadMore]);
}
