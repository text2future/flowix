import { describe, expect, it, vi } from 'vitest';
import { createSaveBarrier } from './save-barrier';

describe('createSaveBarrier', () => {
  it('reports a failed save once and then lets the next attempt proceed', async () => {
    const barrier = createSaveBarrier();
    barrier.setSaving(true);
    barrier.fail();
    barrier.setSaving(false);

    await expect(barrier.flush()).resolves.toBe(false);
    // 粘性失败位会让一次写失败永久否决后续所有导航（用户再也切不走文档）。
    await expect(barrier.flush()).resolves.toBe(true);
  });

  it('fails the current flush when a save is already marked failed', async () => {
    const barrier = createSaveBarrier();
    barrier.fail();

    await expect(barrier.flush()).resolves.toBe(false);
    await expect(barrier.flush()).resolves.toBe(true);
  });

  it('waits for the in-flight save instead of failing early', async () => {
    const barrier = createSaveBarrier();
    barrier.setSaving(true);
    const flushed = barrier.flush();
    barrier.setSaving(false);

    await expect(flushed).resolves.toBe(true);
  });

  it('stops waiting for a write that never settles', async () => {
    vi.useFakeTimers();
    try {
      const barrier = createSaveBarrier();
      barrier.setSaving(true);
      const flushed = barrier.flush(1_000);
      await vi.advanceTimersByTimeAsync(1_000);

      await expect(flushed).resolves.toBe(false);
      // pending 槽位已释放，下一次不会被同一笔永不结算的写卡住。
      await expect(barrier.flush(1_000)).resolves.toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('clears the pending slot on cancel so later flushes are not blocked', async () => {
    const barrier = createSaveBarrier();
    barrier.setSaving(true);
    const flushed = barrier.flush();
    barrier.cancel();

    await expect(flushed).resolves.toBe(true);
    await expect(barrier.flush()).resolves.toBe(true);
  });
});
