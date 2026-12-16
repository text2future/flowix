import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useRecordRevealScroll } from './use-record-reveal-scroll';

it.each([
  { reducedMotion: false, table: false },
  { reducedMotion: true, table: false },
  { reducedMotion: false, table: true },
])('reveals the record with reduced motion=$reducedMotion and table=$table', ({ reducedMotion, table }) => {
  vi.useFakeTimers();
  vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
  const host = document.createElement('div');
  const scroller = document.createElement('div');
  const target = document.createElement('div');
  const scrollIntoView = vi.fn();
  target.scrollIntoView = scrollIntoView;
  const scrollTo = vi.fn();
  scroller.scrollTo = scrollTo;
  scroller.scrollTop = 400;
  scroller.scrollLeft = 300;
  Object.defineProperty(scroller, 'clientHeight', { value: 600 });
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 800, 600));
  vi.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(-300, 600, 1200, 40));
  scroller.append(target);
  document.body.append(host, scroller);
  const root = createRoot(host);
  const settled = vi.fn();
  let reveal!: ReturnType<typeof useRecordRevealScroll>;
  function Probe() {
    reveal = useRecordRevealScroll('new-note');
    return null;
  }

  try {
    act(() => root.render(<Probe />));
    const revealTarget = () => reveal(target, settled, table ? scroller : null);
    act(revealTarget);
    if (table) {
      expect(scrollTo).toHaveBeenCalledWith({ top: 620, left: 0, behavior: 'smooth' });
      expect(scrollIntoView).not.toHaveBeenCalled();
    } else {
      expect(scrollIntoView).toHaveBeenCalledWith({
        behavior: reducedMotion ? 'instant' : 'smooth',
        block: 'center',
        inline: 'nearest',
      });
    }
    if (reducedMotion) {
      expect(settled).toHaveBeenCalledOnce();
      return;
    }

    act(() => {
      for (let frame = 0; frame < 4; frame++) {
        vi.advanceTimersByTime(100);
        scroller.dispatchEvent(new Event('scroll'));
        revealTarget();
      }
    });
    expect(table ? scrollTo : scrollIntoView).toHaveBeenCalledOnce();
    expect(settled).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(150));
    expect(settled).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
    host.remove();
    scroller.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
