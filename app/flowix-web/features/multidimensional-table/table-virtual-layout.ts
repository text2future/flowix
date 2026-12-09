/** Geometry of a read-only virtual table prototype, in data-row coordinates. */
export class TableVirtualLayout {
  private readonly offsets: number[];

  constructor(sizes: readonly number[]) {
    this.offsets = [0];
    for (const size of sizes) {
      if (!Number.isFinite(size) || size <= 0) throw new RangeError('Row heights must be positive and finite');
      this.offsets.push(this.offsets[this.offsets.length - 1] + size);
    }
  }

  get count() { return this.offsets.length - 1; }
  get totalSize() { return this.offsets[this.count]; }

  /** First row whose bottom is below offset, clamped to [0, count]. */
  indexAt(offset: number): number {
    if (!Number.isFinite(offset)) return offset === Infinity ? this.count : 0;
    let low = 0;
    let high = this.count;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.offsets[middle + 1] <= offset) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  /** Return ordered rows and spacer heights, including noncontiguous retained rows. */
  range(top: number, height: number, overscan: number, retained: readonly number[] = []) {
    const padding = Number.isFinite(overscan) ? Math.max(0, Math.floor(overscan)) : 0;
    const start = Math.max(0, this.indexAt(top) - padding);
    const endOffset = top + Math.max(0, height);
    const end = Math.min(this.count, this.indexAt(endOffset) + 1 + padding);
    const indices = new Set<number>();
    for (let index = start; index < end; index += 1) indices.add(index);
    for (const index of retained) if (Number.isInteger(index) && index >= 0 && index < this.count) indices.add(index);
    const rows = [...indices].sort((a, b) => a - b).map((index) => ({
      index,
      start: this.offsets[index],
      size: this.offsets[index + 1] - this.offsets[index],
    }));
    let cursor = 0;
    const segments: ({ type: 'row'; index: number; size: number } | { type: 'spacer'; size: number })[] = [];
    for (const row of rows) {
      if (row.start > cursor) segments.push({ type: 'spacer', size: row.start - cursor });
      segments.push({ type: 'row', index: row.index, size: row.size });
      cursor = row.start + row.size;
    }
    if (cursor < this.totalSize) segments.push({ type: 'spacer', size: this.totalSize - cursor });
    return segments;
  }
}
