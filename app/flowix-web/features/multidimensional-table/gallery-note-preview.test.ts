import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ read: vi.fn(), screenshot: vi.fn(), parse: vi.fn() }));
vi.mock('@platform/tauri/client', () => ({ files: { readNotePreviewPrefix: mocks.read } }));
vi.mock('@features/editor/public/note-preview-api', () => ({ parseNotePreview: mocks.parse }));
vi.mock('html2canvas', () => ({ default: mocks.screenshot }));

beforeEach(() => {
  mocks.read.mockReset();
  mocks.parse.mockReset();
  mocks.screenshot.mockReset();
  mocks.read.mockResolvedValue('# test');
  mocks.parse.mockReturnValue({ type: 'doc', content: [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Preview heading' }] },
    { type: 'preservedHtmlBlock', attrs: { html: '<img src="https://example.org/a">' } },
  ] });
  mocks.screenshot.mockImplementation(async (node: HTMLElement) => {
    expect(node.ownerDocument).not.toBe(document);
    expect(node.textContent).toBe('Preview heading');
    expect(node.querySelector('img,script,iframe')).toBeNull();
    return { toDataURL: () => 'data:image/webp;base64,preview' };
  });
});

it('renders bounded note content in an isolated document and reuses the result', async () => {
  const { requestGalleryNotePreview } = await import('./gallery-note-preview');
  const first = requestGalleryNotePreview('/book/preview-test.md', '/book', 123);
  expect(await first.promise).toBe('data:image/webp;base64,preview');
  const second = requestGalleryNotePreview('/book/preview-test.md', '/book', 123);
  expect(await second.promise).toBe('data:image/webp;base64,preview');
  expect(mocks.read).toHaveBeenCalledTimes(1);
  expect(mocks.screenshot).toHaveBeenCalledTimes(1);
  expect(document.querySelector('iframe')).toBeNull();
});

it('does not read a queued job cancelled before it starts', async () => {
  const { requestGalleryNotePreview } = await import('./gallery-note-preview');
  let release!: (value: string) => void;
  mocks.read.mockImplementationOnce(() => new Promise<string>((resolve) => { release = resolve; }));
  const first = requestGalleryNotePreview('/book/running-test.md', '/book', 123);
  const second = requestGalleryNotePreview('/book/cancel-test.md', '/book', 123);
  second.cancel();
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledWith('/book/running-test.md', '/book'));
  release('# test');
  expect(await first.promise).toBe('data:image/webp;base64,preview');
  expect(await second.promise).toBeNull();
  expect(mocks.read).not.toHaveBeenCalledWith('/book/cancel-test.md', '/book');
});

it('releases a running job when it is cancelled so the next preview can render', async () => {
  const { requestGalleryNotePreview } = await import('./gallery-note-preview');
  mocks.read.mockImplementationOnce(() => new Promise<string>(() => {}));
  const first = requestGalleryNotePreview('/book/stalled.md', '/book', 123);
  const second = requestGalleryNotePreview('/book/after-stalled.md', '/book', 123);
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledWith('/book/stalled.md', '/book'));
  first.cancel();
  expect(await first.promise).toBeNull();
  expect(await second.promise).toBe('data:image/webp;base64,preview');
});

it('retains note reference titles and headings at their original level', async () => {
  const { requestGalleryNotePreview } = await import('./gallery-note-preview');
  mocks.parse.mockReturnValue({ type: 'doc', content: [
    { type: 'heading', attrs: { level: 5 }, content: [{ type: 'text', text: 'Heading' }] },
    { type: 'paragraph', content: [{ type: 'noteReference', attrs: { title: 'Linked note' } }] },
  ] });
  mocks.screenshot.mockImplementation(async (node: HTMLElement) => {
    expect(node.querySelector('h5')?.textContent).toBe('Heading');
    expect(node.textContent).toContain('Linked note');
    return { toDataURL: () => 'data:image/webp;base64,reference' };
  });
  expect(await requestGalleryNotePreview('/book/reference.md', '/book', 123).promise).toBe('data:image/webp;base64,reference');
});

it('times out a stalled read and continues the queue', async () => {
  const { requestGalleryNotePreview } = await import('./gallery-note-preview');
  mocks.read.mockImplementationOnce(() => new Promise<string>(() => {}));
  const first = requestGalleryNotePreview('/book/timeout.md', '/book', 123);
  const second = requestGalleryNotePreview('/book/after-timeout.md', '/book', 123);
  expect(await first.promise).toBeNull();
  expect(await second.promise).toBe('data:image/webp;base64,preview');
}, 15000);

it('removes the isolated frame when a running screenshot is cancelled', async () => {
  const { requestGalleryNotePreview } = await import('./gallery-note-preview');
  mocks.screenshot.mockImplementationOnce(() => new Promise(() => {}));
  const first = requestGalleryNotePreview('/book/stalled-canvas.md', '/book', 123);
  const second = requestGalleryNotePreview('/book/after-canvas.md', '/book', 123);
  await vi.waitFor(() => expect(mocks.screenshot).toHaveBeenCalledTimes(1));
  expect(document.querySelector('iframe')).not.toBeNull();
  first.cancel();
  expect(await first.promise).toBeNull();
  expect(await second.promise).toBe('data:image/webp;base64,preview');
  expect(document.querySelector('iframe')).toBeNull();
});
