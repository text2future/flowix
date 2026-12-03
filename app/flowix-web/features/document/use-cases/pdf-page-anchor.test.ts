import { describe, expect, it } from 'vitest';
import { isPdfPageAnchor, parsePdfPageAnchor } from './pdf-page-anchor';

describe('PDF page anchors', () => {
  it('parses page=N anchors', () => {
    expect(parsePdfPageAnchor('page=3')).toBe(3);
    expect(parsePdfPageAnchor('#page=12')).toBe(12);
    expect(parsePdfPageAnchor(' page = 7 ')).toBe(7);
  });

  it('parses page=N with extra query params', () => {
    expect(parsePdfPageAnchor('page=3&height=400')).toBe(3);
    expect(parsePdfPageAnchor('page=42&view=FitH')).toBe(42);
  });

  it('rejects non-page anchors and invalid pages', () => {
    expect(parsePdfPageAnchor(null)).toBeNull();
    expect(parsePdfPageAnchor(undefined)).toBeNull();
    expect(parsePdfPageAnchor('')).toBeNull();
    expect(parsePdfPageAnchor('实验步骤')).toBeNull();
    expect(parsePdfPageAnchor('page=介绍')).toBeNull();
    expect(parsePdfPageAnchor('page=0')).toBeNull();
    expect(parsePdfPageAnchor('page=-1')).toBeNull();
    expect(parsePdfPageAnchor('page=100001')).toBeNull();
    expect(parsePdfPageAnchor('pages=3')).toBeNull();
  });

  it('identifies page anchors including invalid ones', () => {
    expect(isPdfPageAnchor('page=3')).toBe(true);
    expect(isPdfPageAnchor('#page=0')).toBe(true);
    expect(isPdfPageAnchor('page=介绍')).toBe(true);
    expect(isPdfPageAnchor('实验步骤')).toBe(false);
    expect(isPdfPageAnchor(null)).toBe(false);
  });
});
