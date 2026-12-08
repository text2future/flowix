/** A write that never settles must not pin navigation forever. */
const DEFAULT_FLUSH_TIMEOUT_MS = 8_000;
const TIMED_OUT = Symbol('save-barrier-timeout');

function raceTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | typeof TIMED_OUT> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(TIMED_OUT), timeoutMs);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error: unknown) => { clearTimeout(timer); reject(error); },
    );
  });
}

/**
 * Wait for the full save transaction, including work performed after its write.
 *
 * A failed save blocks the navigation that observes it, and then the failure is
 * reported once and cleared. Keeping the flag would let one failed write veto
 * every later attempt, which locks the window: the user can never leave the
 * surface again. Callers are expected to surface the refusal to the user.
 */
export function createSaveBarrier() {
  let failed = false;
  let pending: { promise: Promise<boolean>; resolve: (saved: boolean) => void } | null = null;
  const settle = (saved: boolean) => {
    const completed = pending;
    pending = null;
    completed?.resolve(saved);
  };
  return {
    setSaving(saving: boolean) {
      if (saving) {
        if (pending) return;
        failed = false;
        let resolve!: (saved: boolean) => void;
        const promise = new Promise<boolean>((done) => { resolve = done; });
        pending = { promise, resolve };
      } else {
        settle(!failed);
      }
    },
    fail() { failed = true; },
    resetFailure() { failed = false; },
    cancel() { settle(false); },
    async flush(timeoutMs = DEFAULT_FLUSH_TIMEOUT_MS): Promise<boolean> {
      while (pending) {
        const settled = await raceTimeout(pending.promise, timeoutMs);
        if (settled === TIMED_OUT) {
          // The write is still in flight after the grace period: report failure
          // and drop the pending slot, so the next attempt is not blocked by a
          // promise nothing will ever resolve.
          failed = true;
          settle(false);
          break;
        }
        if (settled === false) break;
      }
      if (!failed) return true;
      failed = false;
      return false;
    },
  };
}
