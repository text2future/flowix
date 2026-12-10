export const TABLE_IMAGE_MAX_CHARACTERS = 8 * 1024 * 1024;
export type TableImageStatus = 'pending' | 'ready' | 'failed' | 'budget';

/** One table session owns the bounded cache and the concurrency limit for its active view. */
export class TableImageLoader {
  private readonly cache = new Map<string, string | null>();
  private cachedCharacters = 0;
  private readonly running = new Set<string>();
  private wanted = new Set<string>();
  private requested = new Set<string>();
  private readonly budgetBlocked = new Map<string, number>();

  constructor(
    private readonly read: (path: string) => Promise<string | null>,
    private readonly onChange: () => void,
    private readonly concurrency = 4,
    private readonly limits = { maxEntries: 128, maxCharacters: TABLE_IMAGE_MAX_CHARACTERS },
  ) {}

  get(path: string): string | null | undefined {
    return this.cache.get(path);
  }

  status(path: string): TableImageStatus {
    if (this.cache.has(path)) return this.cache.get(path) === null ? 'failed' : 'ready';
    if (this.budgetBlocked.has(path) || (this.requested.has(path) && !this.wanted.has(path))) return 'budget';
    return 'pending';
  }

  /** Retry a failed or budget-deferred image, giving it priority in the window. */
  retry(path: string): void {
    if (this.cache.get(path) === null) this.cache.delete(path);
    this.budgetBlocked.delete(path);
    this.setPaths([path, ...this.requested]);
  }

  setPaths(paths: Iterable<string>): boolean {
    const requested = new Set(paths);
    const previous = [...this.requested];
    const changed = previous.length !== requested.size || [...requested].some((path, index) => previous[index] !== path);
    this.requested = requested;
    const nextWanted = [...requested].slice(0, this.limits.maxEntries);
    const nextWantedSet = new Set(nextWanted);
    for (const path of this.budgetBlocked.keys()) {
      if (!nextWantedSet.has(path)) this.budgetBlocked.delete(path);
    }
    // Retry transient failures only after the image leaves and re-enters the
    // window, not on every render while it remains visible.
    for (const path of this.wanted) {
      if (!nextWantedSet.has(path) && this.cache.get(path) === null) this.cache.delete(path);
    }
    this.wanted = nextWantedSet;
    for (const path of this.wanted) {
      if (!this.cache.has(path)) continue;
      const value = this.cache.get(path)!;
      this.cache.delete(path);
      this.cache.set(path, value);
    }
    this.evict();
    this.pump();
    return changed;
  }

  private evict(): void {
    // Keep the current window within the same budget as the offscreen cache.
    // Paths are ordered by the caller's visible-window order, so earlier cards
    // keep their images first when several visible images exceed the budget.
    const protectedWanted = new Set<string>();
    let protectedCharacters = 0;
    let protectedWantedCharacters = 0;
    let reservedWantedEntries = 0;
    for (const path of this.wanted) {
      const blockedSize = this.budgetBlocked.get(path);
      if (blockedSize !== undefined) {
        if (blockedSize > this.limits.maxCharacters - protectedCharacters) continue;
        // A higher-priority image may have left the window. Reserve its former
        // size now, so lower-priority cached images cannot keep it from loading.
        this.budgetBlocked.delete(path);
        protectedCharacters += blockedSize;
        reservedWantedEntries += 1;
        continue;
      }
      if (!this.cache.has(path)) {
        reservedWantedEntries += 1;
        continue;
      }
      const value = this.cache.get(path)!;
      const size = value?.length ?? 0;
      if (value === null || size <= this.limits.maxCharacters - protectedCharacters) {
        protectedWanted.add(path);
        protectedCharacters += size;
        protectedWantedCharacters += size;
        continue;
      }
      this.cache.delete(path);
      this.cachedCharacters -= size;
      this.budgetBlocked.set(path, size);
    }

    let unprotectedCharacters = this.cachedCharacters - protectedWantedCharacters;
    let unprotectedEntries = this.cache.size - protectedWanted.size;
    const offscreenCharacterAllowance = Math.max(0, this.limits.maxCharacters - protectedCharacters);
    const offscreenEntryAllowance = Math.max(0, this.limits.maxEntries - protectedWanted.size - reservedWantedEntries);
    for (const [path, value] of this.cache) {
      if (unprotectedEntries <= offscreenEntryAllowance && unprotectedCharacters <= offscreenCharacterAllowance) break;
      if (protectedWanted.has(path)) continue;
      this.cache.delete(path);
      const size = value?.length ?? 0;
      this.cachedCharacters -= size;
      unprotectedCharacters -= size;
      unprotectedEntries -= 1;
    }
  }

  private pump(): void {
    for (const path of this.wanted) {
      if (this.running.size >= this.concurrency) break;
      if (this.cache.has(path) || this.running.has(path) || this.budgetBlocked.has(path)) continue;
      this.running.add(path);
      // Native reads cannot be aborted; obsolete queued paths are never started.
      void Promise.resolve().then(() => this.read(path)).catch(() => null).then((value) => {
        this.running.delete(path);
        if (value !== null || this.wanted.has(path)) {
          this.cache.set(path, value);
          this.cachedCharacters += value?.length ?? 0;
        }
        this.evict();
        if (this.wanted.has(path)) this.onChange();
        this.pump();
      });
    }
  }
}
