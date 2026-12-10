/** Serializes refreshes within a session. Reset discards work waiting for an old session. */
export function createTableSyncQueue<T>(onError: (error: unknown) => void, maxPending = Number.POSITIVE_INFINITY) {
  const pendingLimit = Number.isFinite(maxPending) ? Math.max(1, Math.floor(maxPending)) : Number.POSITIVE_INFINITY;
  let generation = 0;
  let queue: Array<(() => Promise<void>) | undefined> = [];
  let nextIndex = 0;
  let running = false;
  let collapsedPending = false;

  const drain = async (current: number) => {
    while (generation === current && nextIndex < queue.length) {
      const task = queue[nextIndex];
      queue[nextIndex++] = undefined;
      collapsedPending = false;
      try { await task!(); } catch (error) { onError(error); }
      if (generation === current && nextIndex >= 1024 && nextIndex * 2 >= queue.length) {
        queue = queue.slice(nextIndex);
        nextIndex = 0;
      }
    }
    if (generation === current) {
      queue = [];
      nextIndex = 0;
      running = false;
    }
  };

  return {
    enqueue(value: T, run: (value: T) => Promise<void>, collapsePending?: (latest: T) => T) {
      if (collapsedPending) return;
      const pendingCount = queue.length - nextIndex;
      if (collapsePending && pendingCount >= pendingLimit) {
        // Replace stale queued refreshes with one caller-defined reconciliation.
        // The task already running is allowed to finish before this one starts.
        queue = [() => run(collapsePending(value))];
        nextIndex = 0;
        collapsedPending = true;
      } else {
        queue.push(() => run(value));
      }
      if (running) return;
      running = true;
      void drain(generation);
    },
    reset() {
      generation += 1;
      queue = [];
      nextIndex = 0;
      running = false;
      collapsedPending = false;
    },
  };
}
