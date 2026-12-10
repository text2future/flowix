import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { GalleryCardImage } from './gallery-card-image';

const request = vi.hoisted(() => vi.fn());
vi.mock('./gallery-note-preview', () => ({ requestGalleryNotePreview: request }));

afterEach(() => { vi.unstubAllGlobals(); request.mockReset(); });

it('generates only near the viewport and only after existing covers fail', async () => {
  let notify!: IntersectionObserverCallback;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { notify = callback; }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  const cancel = vi.fn();
  request.mockReturnValue({ promise: Promise.resolve('data:image/webp;base64,test'), cancel });
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => root.render(<GalleryCardImage sources={['cover.png']}
      note={{ path: '/book/a.md', notebook: '/book', modified: 1 }} />));
    const target = container.querySelector('span')!;
    await act(async () => notify([{ isIntersecting: true, target } as unknown as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(request).not.toHaveBeenCalled();
    await act(async () => container.querySelector('img')!.dispatchEvent(new Event('error')));
    expect(request).toHaveBeenCalledWith('/book/a.md', '/book', 1);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('data:image/webp;base64,test');
    await act(async () => notify([{ isIntersecting: false, target } as unknown as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(cancel).toHaveBeenCalled();
  } finally { act(() => root.unmount()); }
});

it('retries a failed preview after leaving and re-entering the viewport', async () => {
  let notify!: IntersectionObserverCallback;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { notify = callback; }
    observe() {} unobserve() {} disconnect() {}
  });
  request.mockReturnValueOnce({ promise: Promise.resolve(null), cancel: vi.fn() })
    .mockReturnValueOnce({ promise: Promise.resolve('data:image/webp;base64,retry'), cancel: vi.fn() });
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => root.render(<GalleryCardImage sources={[]}
      note={{ path: '/book/retry.md', notebook: '/book', modified: 1 }} />));
    const target = container.querySelector('span')!;
    const visibility = (isIntersecting: boolean) => notify([{ isIntersecting, target } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
    await act(async () => visibility(true));
    expect(request).toHaveBeenCalledTimes(1);
    await act(async () => visibility(false));
    await act(async () => visibility(true));
    expect(request).toHaveBeenCalledTimes(2);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('data:image/webp;base64,retry');
  } finally { act(() => root.unmount()); }
});
