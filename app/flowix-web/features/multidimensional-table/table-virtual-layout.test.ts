import { describe, expect, it } from 'vitest';
import { TableVirtualLayout } from './table-virtual-layout';

describe('read-only table virtual geometry', () => {
  it('finds visible variable-height rows and leaves space for everything else', () => {
    const layout = new TableVirtualLayout([10, 20, 30, 40, 50]);
    expect(layout.indexAt(9)).toBe(0);
    expect(layout.indexAt(10)).toBe(1);
    expect(layout.range(10, 19, 0)).toEqual([
      { type: 'spacer', size: 10 }, { type: 'row', index: 1, size: 20 }, { type: 'spacer', size: 120 },
    ]);
  });
  it('accounts for gaps between noncontiguous retained rows', () => {
    const layout = new TableVirtualLayout(Array(100).fill(10));
    const segments = layout.range(500, 20, 1, [0, 99, 0]);
    expect(segments.filter((segment) => segment.type === 'row').map((segment) => segment.index)).toEqual([0, 49, 50, 51, 52, 53, 99]);
    expect(segments.reduce((sum, segment) => sum + segment.size, 0)).toBe(1000);
  });
  it('bounds empty and out-of-range scroll positions and rejects invalid heights', () => {
    expect(new TableVirtualLayout([]).range(0, 100, 10)).toEqual([]);
    expect(new TableVirtualLayout([10, 10]).range(500, 10, 0)).toEqual([{ type: 'spacer', size: 20 }]);
    expect(() => new TableVirtualLayout([0])).toThrow(RangeError);
  });
});
