import { describe, expect, it } from 'vitest';
import { flattenPdfOutline, type PdfOutlineTree } from './pdf-outline';

const tree: PdfOutlineTree[] = [
  {
    title: ' Chapter 1 ',
    pageIndex: 0,
    children: [
      { title: 'Section 1.1', pageIndex: 1, children: [] },
      { title: '', pageIndex: null, children: [] },
    ],
  },
  { title: 'Chapter 2', pageIndex: 4, children: [] },
];

describe('flattenPdfOutline', () => {
  it('walks depth-first and records nesting depth', () => {
    expect(flattenPdfOutline(tree).map((row) => [row.title, row.depth, row.pageIndex]))
      .toEqual([
        ['Chapter 1', 0, 0],
        ['Section 1.1', 1, 1],
        ['', 1, null],
        ['Chapter 2', 0, 4],
      ]);
  });

  it('builds stable ids that do not depend on titles', () => {
    const rows = flattenPdfOutline(tree);
    expect(rows.map((row) => row.id)).toEqual(['root-0', 'root-0-0', 'root-0-1', 'root-1']);
    expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
  });

  it('keeps entries without a destination so the outline mirrors the source', () => {
    expect(flattenPdfOutline(tree).filter((row) => row.pageIndex === null)).toHaveLength(1);
  });

  it('returns an empty list for documents without an outline', () => {
    expect(flattenPdfOutline([])).toEqual([]);
  });
});
