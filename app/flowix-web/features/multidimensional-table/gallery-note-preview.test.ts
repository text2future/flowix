import { beforeEach, expect, it, vi } from 'vitest';
import { createHash, webcrypto } from 'node:crypto';

const mocks = vi.hoisted(() => ({ read: vi.fn(), screenshot: vi.fn() }));
vi.mock('@platform/tauri/client', () => ({ files: { readNotePreviewPrefix: mocks.read } }));
vi.mock('html2canvas', () => ({ default: mocks.screenshot }));

const previewMarkdown = '---\ntitle: Metadata\n---\n# Preview heading\n\n<img src="https://example.org/a">';

beforeEach(() => {
  mocks.read.mockReset();
  mocks.screenshot.mockReset();
  mocks.read.mockResolvedValue(previewMarkdown);
  mocks.screenshot.mockImplementation(async (node: HTMLElement, options: { canvas: HTMLCanvasElement }) => {
    expect(node.ownerDocument).not.toBe(document);
    expect(options.canvas.ownerDocument).toBe(node.ownerDocument);
    expect([options.canvas.width, options.canvas.height]).toEqual([400, 480]);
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

it('regenerates a preview cached before Wiki reference rendering changed', async () => {
  const path = '/book/old-wiki-preview.md';
  const root = document.documentElement;
  const style = getComputedStyle(root);
  const typography = ['--editor-font-size', '--editor-line-height'].map((name) => style.getPropertyValue(name).trim());
  const oldKey = JSON.stringify([path, '/book', 123, root.style.colorScheme === 'dark', root.dataset.theme ?? 'default', typography, 3]);
  const oldUrl = `https://flowix-preview.invalid/${createHash('sha256').update(oldKey).digest('hex')}`;
  const match = vi.fn(async (request: Request) => request.url === oldUrl
    ? new Response('data:image/webp;base64,old')
    : undefined);
  vi.stubGlobal('crypto', webcrypto);
  vi.stubGlobal('caches', { open: async () => ({ match, put: vi.fn(), keys: async () => [] }) });
  try {
    const { requestGalleryNotePreview } = await import('./gallery-note-preview');
    expect(await requestGalleryNotePreview(path, '/book', 123).promise).toBe('data:image/webp;base64,preview');
    expect(match).toHaveBeenCalledOnce();
    expect(mocks.screenshot).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('does not read a queued job cancelled before it starts', async () => {
  const { requestGalleryNotePreview } = await import('./gallery-note-preview');
  let release!: (value: string) => void;
  mocks.read.mockImplementationOnce(() => new Promise<string>((resolve) => { release = resolve; }));
  const first = requestGalleryNotePreview('/book/running-test.md', '/book', 123);
  const second = requestGalleryNotePreview('/book/cancel-test.md', '/book', 123);
  second.cancel();
  await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledWith('/book/running-test.md', '/book'));
  release(previewMarkdown);
  expect(await first.promise).toBe('data:image/webp;base64,preview');
  expect(await second.promise).toBeNull();
  expect(mocks.read).not.toHaveBeenCalledWith('/book/cancel-test.md', '/book');
});

it('returns a cached preview while an uncached note is still reading', async () => {
  const { requestGalleryNotePreview } = await import('./gallery-note-preview');
  const requestCached = () => requestGalleryNotePreview('/book/warm-preview.md', '/book', 123);
  expect(await requestCached().promise).toBe('data:image/webp;base64,preview');
  mocks.read.mockImplementationOnce(() => new Promise<string>(() => {}));
  const stalled = requestGalleryNotePreview('/book/uncached-preview.md', '/book', 123);
  try {
    await vi.waitFor(() => expect(mocks.read).toHaveBeenCalledWith('/book/uncached-preview.md', '/book'));
    expect(await requestCached().promise).toBe('data:image/webp;base64,preview');
    expect(mocks.screenshot).toHaveBeenCalledTimes(1);
  } finally {
    stalled.cancel();
    await stalled.promise;
  }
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
  mocks.read.mockResolvedValue('##### Heading\n\nSee [[./notes/target.md#Section|Linked note]] for details.');
  mocks.screenshot.mockImplementation(async (node: HTMLElement) => {
    expect(node.querySelector('h5')?.textContent).toBe('Heading');
    expect(node.querySelector('p')?.textContent).toBe('See Linked note for details.');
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

it('separates tasks from ordinary lists and keeps nested items outside the completed paragraph', async () => {
  const { requestGalleryNotePreview } = await import('./gallery-note-preview');
  mocks.read.mockResolvedValue('- [ ] 哈哈\n- [x] 完成\n  - [ ] 子项\n- 普通\n- [ ]\n\n3. 第三项');
  mocks.screenshot.mockImplementationOnce(async (node: HTMLElement) => {
    expect(node.querySelectorAll('ul[data-type="taskList"] > li > .preview-checkbox')).toHaveLength(4);
    expect(node.querySelector('li[data-checked="true"] > div > p')?.textContent).toBe('完成');
    expect(node.querySelector('li[data-checked="true"] li > div > p')?.textContent).toBe('子项');
    expect(node.querySelector('ul:not([data-type]) > li')?.textContent).toBe('普通');
    expect(node.querySelector('ol')?.start).toBe(3);
    return { toDataURL: () => 'tasks' };
  });
  expect(await requestGalleryNotePreview('/book/tasks.md', '/book', 1).promise).toBe('tasks');
});

it('decodes prose once without interpreting HTML or changing literal code', async () => {
  const { requestGalleryNotePreview } = await import('./gallery-note-preview');
  mocks.read.mockResolvedValue('A&nbsp;B &#160; &amp;nbsp; &lt;img&gt;<br>[链接](https://example.org) `&nbsp;`');
  mocks.screenshot.mockImplementationOnce(async (node: HTMLElement) => {
    expect(node.textContent).toBe('A\u00a0B \u00a0 &nbsp; <img>链接 &nbsp;');
    expect(node.querySelector('br')).not.toBeNull();
    expect(node.querySelector('img,[href]')).toBeNull();
    expect(node.querySelector('code')?.textContent).toBe('&nbsp;');
    return { toDataURL: () => 'entities' };
  });
  expect(await requestGalleryNotePreview('/book/entities.md', '/book', 1).promise).toBe('entities');
});

it('renders a blank paragraph for a note containing only a nonbreaking space', async () => {
  const { requestGalleryNotePreview } = await import('./gallery-note-preview');
  mocks.read.mockResolvedValue('&nbsp;');
  mocks.screenshot.mockImplementationOnce(async (node: HTMLElement) => {
    expect(node.querySelector('p')?.textContent).toBe('\u00a0');
    return { toDataURL: () => 'blank' };
  });
  expect(await requestGalleryNotePreview('/book/blank.md', '/book', 1).promise).toBe('blank');
});
