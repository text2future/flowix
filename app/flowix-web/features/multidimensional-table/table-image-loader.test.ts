import { expect, it, vi } from 'vitest';
import { TableImageLoader } from './table-image-loader';

const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

it('reuses images across appended pages and publishes each completed image', async () => {
  const read = vi.fn(async (path: string) => `url:${path}`);
  const changed = vi.fn();
  const loader = new TableImageLoader(read, changed);
  loader.setPaths(['a', 'a', 'b']);
  await flush();
  expect(read).toHaveBeenCalledTimes(2);
  expect(changed).toHaveBeenCalledTimes(2);
  expect(loader.get('a')).toBe('url:a');
  loader.setPaths(['a', 'b', 'c']);
  await flush();
  expect(read.mock.calls.map(([path]) => path)).toEqual(['a', 'b', 'c']);
});

it('shares a concurrency limit and drops obsolete queued work', async () => {
  const pending = new Map<string, (value: string) => void>();
  const read = vi.fn((path: string) => new Promise<string>((resolve) => pending.set(path, resolve)));
  const changed = vi.fn();
  const loader = new TableImageLoader(read, changed, 2);
  loader.setPaths(['a', 'b', 'obsolete']);
  await flush();
  loader.setPaths(['a', 'b', 'c', 'd']);
  await flush();
  expect(read).toHaveBeenCalledTimes(2);
  pending.get('a')!('url:a');
  await flush();
  expect(read.mock.calls.map(([path]) => path)).toEqual(['a', 'b', 'c']);
  loader.setPaths([]);
  pending.get('b')!('url:b');
  pending.get('c')!('url:c');
  await flush();
  expect(read).toHaveBeenCalledTimes(3);
  expect(changed).toHaveBeenCalledTimes(1);
});

it('caches failures without retrying on every render', async () => {
  const read = vi.fn(async () => { throw new Error('missing'); });
  const changed = vi.fn();
  const loader = new TableImageLoader(read, changed, 1);
  loader.setPaths(['missing']);
  await flush();
  expect(loader.get('missing')).toBeNull();
  loader.setPaths(['missing']);
  await flush();
  expect(read).toHaveBeenCalledTimes(1);

});

it('evicts least recently used offscreen images while retaining wanted images', async () => {
  const read = vi.fn(async (path: string) => `url:${path}`);
  const loader = new TableImageLoader(read, vi.fn(), 4, { maxEntries: 2, maxCharacters: 100 });
  loader.setPaths(['a', 'b']);
  await flush();
  loader.setPaths(['a']);
  loader.setPaths(['a', 'c']);
  await flush();
  expect(loader.get('a')).toBe('url:a');
  expect(loader.get('b')).toBeUndefined();
  expect(loader.get('c')).toBe('url:c');
  loader.setPaths(['b']);
  await flush();
  expect(read.mock.calls.filter(([path]) => path === 'b')).toHaveLength(2);
});

it('enforces the content budget on visible images and reloads them when they fit', async () => {
  const loader = new TableImageLoader(async (path) => path.repeat(8), vi.fn(), 4, { maxEntries: 10, maxCharacters: 10 });
  loader.setPaths(['a', 'b']);
  await flush();
  expect(loader.get('a')).toBe('a'.repeat(8));
  expect(loader.get('b')).toBeUndefined();
  loader.setPaths(['b']);
  await flush();
  expect(loader.get('a')).toBeUndefined();
  expect(loader.get('b')).toBe('b'.repeat(8));
});

it('retries a failed read after the image leaves and re-enters the window', async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error('temporary')).mockResolvedValue('recovered');
  const loader = new TableImageLoader(read, vi.fn());
  loader.setPaths(['a']);
  await flush();
  expect(loader.get('a')).toBeNull();
  loader.setPaths(['a']);
  await flush();
  expect(read).toHaveBeenCalledTimes(1);
  loader.setPaths([]);
  loader.setPaths(['a']);
  await flush();
  expect(loader.get('a')).toBe('recovered');
  expect(read).toHaveBeenCalledTimes(2);
});

it('prioritizes an explicitly retried image while respecting the cache budget', async () => {
  const read = vi.fn(async (path: string) => path.repeat(8));
  const loader = new TableImageLoader(read, vi.fn(), 2, { maxEntries: 2, maxCharacters: 10 });
  loader.setPaths(['a', 'b', 'c']);
  await flush();
  expect(loader.get('a')).toBe('a'.repeat(8));
  expect(loader.get('c')).toBeUndefined();
  loader.retry('c');
  await flush();
  expect(loader.get('c')).toBe('c'.repeat(8));
  expect(loader.get('a')).toBeUndefined();
});

it('marks images beyond the entry limit as budget deferred and permits explicit retry', async () => {
  const loader = new TableImageLoader(async (path) => `url:${path}`, vi.fn(), 2, { maxEntries: 2, maxCharacters: 100 });
  loader.setPaths(['a', 'b', 'c', 'd']);
  await flush();
  expect(loader.status('c')).toBe('budget');
  expect(loader.status('d')).toBe('budget');
  loader.retry('c');
  await flush();
  expect(loader.status('c')).toBe('ready');
  expect(loader.status('d')).toBe('budget');
});
