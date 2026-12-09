import { describe, expect, it } from 'vitest';
import { explicitAnchorForViewBoundary, reorderExplicitTableRecords } from './table-reorder-records';
import type { TableRecord } from './model';

const records = ['A', 'B', 'C', 'D'].map((id): TableRecord => ({ id, note_path: `${id}.md`, updated_at: '' }));
const ids = (items: TableRecord[] | null) => items?.map((item) => item.id);

describe('table reorder boundaries', () => {
  it('preserves hidden records when resolving a filtered view', () => {
    const explicit = new Set(records.map((record) => record.id));
    const anchor = explicitAnchorForViewBoundary(['A', 'C', 'D'], explicit, 1, 'D');
    expect(anchor).toBe('C');
    expect(ids(reorderExplicitTableRecords(records, 'D', anchor!))).toEqual(['A', 'B', 'D', 'C']);
    expect(ids(reorderExplicitTableRecords(records, 'A', 'D'))).toEqual(['B', 'C', 'A', 'D']);
  });
  it('skips rule rows and the source when choosing a persistable anchor', () => {
    const explicit = new Set(['A', 'C']);
    expect(explicitAnchorForViewBoundary(['A', 'rule', 'C'], explicit, 1, 'A')).toBe('C');
    expect(explicitAnchorForViewBoundary(['A', 'rule', 'C'], explicit, 2, 'A')).toBe('C');
    expect(explicitAnchorForViewBoundary(['A', 'rule', 'C'], explicit, 3, 'A')).toBeNull();
    expect(explicitAnchorForViewBoundary(['A'], explicit, -1)).toBeUndefined();
  });
  it('rejects deleted anchors and sources instead of moving to the end', () => {
    expect(reorderExplicitTableRecords(records, 'A', 'missing')).toBeNull();
    expect(reorderExplicitTableRecords(records, 'missing', 'A')).toBeNull();
    expect(reorderExplicitTableRecords(records, 'A', 'A')).toBeNull();
    expect(ids(reorderExplicitTableRecords(records, 'A', null))).toEqual(['B', 'C', 'D', 'A']);
  });
});
