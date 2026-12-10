import { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { files } from '@platform/tauri/client';
import { useTableImages, type TableImageReference } from './use-table-images';

vi.mock('@platform/tauri/client', () => ({ files: { readImage: vi.fn(async (path: string) => `url:${path}`), readImagePreview: vi.fn(async (path: string) => `url:${path}`) } }));

it('reuses appended images under StrictMode and resets on table reload or notebook change', async () => {
  let images: Record<string, string | null> = {};
  function Probe({ references, generation = 1, notebook = '/notebook' }: {
    references: TableImageReference[]; generation?: number; notebook?: string;
  }) {
    images = useTableImages(references, notebook, generation).urls;
    return null;
  }
  const root = createRoot(document.createElement('div'));
  const first = [{ key: 'a', path: 'a.png' }];
  const appended = [...first, { key: 'b', path: 'b.png' }];
  try {
    await act(async () => root.render(<StrictMode><Probe references={first} /></StrictMode>));
    expect(files.readImagePreview).toHaveBeenCalledTimes(1);
    expect(images.a).toBe('url:/notebook/a.png');
    await act(async () => root.render(<StrictMode><Probe references={appended} /></StrictMode>));
    expect(files.readImagePreview).toHaveBeenCalledTimes(2);
    expect(images.b).toBe('url:/notebook/b.png');
    await act(async () => root.render(<StrictMode><Probe references={first} generation={2} /></StrictMode>));
    expect(files.readImagePreview).toHaveBeenCalledTimes(3);
    await act(async () => root.render(<StrictMode><Probe references={first} generation={2} notebook="/other" /></StrictMode>));
    expect(images.a).toBe('url:/other/a.png');
    expect(files.readImagePreview).toHaveBeenCalledTimes(4);
  } finally { act(() => root.unmount()); }
});

it('keeps empty image props stable when unrelated rows change', async () => {
  let images: Record<string, string | null> = {};
  function Probe({ references }: { references: TableImageReference[] }) {
    images = useTableImages(references, '/notebook', 1).urls;
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe references={[]} />));
    const first = images;
    await act(async () => root.render(<Probe references={[]} />));
    expect(images).toBe(first);
  } finally { act(() => root.unmount()); }
});

it('uses bounded raster previews, falls back when unsupported, and preserves animated images', async () => {
  vi.mocked(files.readImage).mockClear();
  vi.mocked(files.readImagePreview).mockClear();
  vi.mocked(files.readImagePreview).mockResolvedValueOnce('preview').mockResolvedValueOnce(null);
  let images: Record<string, string | null> = {};
  const references = [
    { key: 'preview', path: 'large.jpg' },
    { key: 'fallback', path: 'unsupported.webp' },
    { key: 'animated', path: 'animated.gif' },
  ];
  function Probe() { images = useTableImages(references, '/notebook', 1).urls; return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    expect(files.readImagePreview).toHaveBeenCalledTimes(2);
    expect(files.readImagePreview).toHaveBeenCalledWith('/notebook/large.jpg', '/notebook', 640);
    expect(files.readImage).toHaveBeenCalledTimes(2);
    expect(images).toEqual({ preview: 'preview', fallback: 'url:/notebook/unsupported.webp', animated: 'url:/notebook/animated.gif' });
  } finally { act(() => root.unmount()); }
});

it('retries a visible failed image without requiring it to leave the window', async () => {
  vi.mocked(files.readImagePreview).mockClear().mockResolvedValueOnce(null).mockResolvedValueOnce('recovered');
  vi.mocked(files.readImage).mockClear().mockResolvedValueOnce(null);
  let images!: ReturnType<typeof useTableImages>;
  const references = [{ key: 'a', path: 'a.png' }];
  function Probe() { images = useTableImages(references, '/notebook', 1); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    expect(images.urls.a).toBeNull();
    expect(images.statuses.a).toBe('failed');
    await act(async () => { images.retry('a.png'); });
    expect(images.urls.a).toBe('recovered');
    expect(images.statuses.a).toBe('ready');
    expect(files.readImagePreview).toHaveBeenCalledTimes(2);
  } finally { act(() => root.unmount()); }
});

it('falls back to a static preview for an animation larger than the cache budget', async () => {
  vi.mocked(files.readImage).mockClear().mockResolvedValueOnce('x'.repeat(8 * 1024 * 1024 + 1));
  vi.mocked(files.readImagePreview).mockClear().mockResolvedValueOnce('small-preview');
  let images!: ReturnType<typeof useTableImages>;
  const references = [{ key: 'gif', path: 'large.gif' }];
  function Probe() { images = useTableImages(references, '/notebook', 1); return null; }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    expect(images.urls.gif).toBe('small-preview');
    expect(images.statuses.gif).toBe('ready');
    expect(files.readImagePreview).toHaveBeenCalledWith('/notebook/large.gif', '/notebook', 640);
  } finally { act(() => root.unmount()); }
});
