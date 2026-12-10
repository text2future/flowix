import { expect, it, vi } from 'vitest';
import { createTableSyncQueue } from './table-sync-queue';

it('discards queued work on reset and lets the new session run immediately', async () => {
  const queue = createTableSyncQueue<string>(vi.fn());
  const seen: string[] = [];
  let finish!: () => void;
  const run = async (value: string) => {
    seen.push(value);
    if (value === 'old-active') await new Promise<void>((resolve) => { finish = resolve; });
  };
  queue.enqueue('old-active', run);
  queue.enqueue('old-waiting', run);
  queue.reset();
  queue.enqueue('new-session', run);
  finish();
  await Promise.resolve();
  expect(seen).toEqual(['old-active', 'new-session']);
});

it('continues processing after a task throws', async () => {
  const report = vi.fn();
  const queue = createTableSyncQueue<number>(report);
  const seen: number[] = [];
  const run = async (value: number) => {
    if (value === 1) throw new Error('failed');
    seen.push(value);
  };
  queue.enqueue(1, run);
  queue.enqueue(2, run);
  await vi.waitFor(() => expect(seen).toEqual([2]));
  expect(report).toHaveBeenCalledOnce();
});

it('processes a burst in order and remains usable after draining', async () => {
  const queue = createTableSyncQueue<number>(vi.fn());
  const seen: number[] = [];
  let release!: () => void;
  const run = async (value: number) => {
    if (value === 0) await new Promise<void>((resolve) => { release = resolve; });
    seen.push(value);
  };
  for (let i = 0; i < 2000; i++) queue.enqueue(i, run);
  expect(seen).toEqual([]);
  release();
  await vi.waitFor(() => expect(seen).toHaveLength(2000));
  expect(seen).toEqual(Array.from({ length: 2000 }, (_, index) => index));
  queue.enqueue(2000, run);
  await vi.waitFor(() => expect(seen.at(-1)).toBe(2000));
});

it('collapses an overflowing burst and queues changes arriving during reconciliation', async () => {
  const queue = createTableSyncQueue<string>(vi.fn(), 2);
  const seen: string[] = [];
  let finishFirst!: () => void;
  let finishScan!: () => void;
  const run = async (value: string) => {
    seen.push(value);
    if (value === 'active') await new Promise<void>((resolve) => { finishFirst = resolve; });
    if (value === 'full-scan') await new Promise<void>((resolve) => { finishScan = resolve; });
  };
  const collapse = () => 'full-scan';
  queue.enqueue('active', run, collapse);
  queue.enqueue('one', run, collapse);
  queue.enqueue('two', run, collapse);
  queue.enqueue('overflow', run, collapse);
  queue.enqueue('covered-by-scan', run, collapse);
  expect(seen).toEqual(['active']);
  finishFirst();
  await vi.waitFor(() => expect(seen).toEqual(['active', 'full-scan']));
  queue.enqueue('during-scan', run, collapse);
  finishScan();
  await vi.waitFor(() => expect(seen).toEqual(['active', 'full-scan', 'during-scan']));
});
