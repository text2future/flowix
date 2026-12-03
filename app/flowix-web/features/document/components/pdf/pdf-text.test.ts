import { describe, expect, it } from 'vitest';
import { buildPdfPageText, findPdfTextMatches, normalizePdfText } from './pdf-text';

describe('buildPdfPageText', () => {
  it('joins runs with spaces and keeps line breaks from hasEOL', () => {
    expect(buildPdfPageText([
      { str: 'Hello' },
      { str: 'world', hasEOL: true },
      { str: 'second line' },
    ])).toBe('Hello world second line');
  });

  it('drops empty runs but keeps the break they carry', () => {
    expect(buildPdfPageText([{ str: 'a' }, { str: '', hasEOL: true }, { str: 'b' }]))
      .toBe('a b');
  });
});

describe('normalizePdfText', () => {
  it('collapses every whitespace run', () => {
    expect(normalizePdfText('  a\n\tb  ')).toBe('a b');
  });
});

describe('findPdfTextMatches', () => {
  it('is case-insensitive and reports every non-overlapping hit', () => {
    const matches = findPdfTextMatches('Alpha alpha ALPHA', 'alpha');
    expect(matches.map((match) => match.offset)).toEqual([0, 6, 12]);
  });

  it('finds CJK queries', () => {
    const matches = findPdfTextMatches('第一章 绪论，第一章小结', '第一章');
    expect(matches).toHaveLength(2);
    expect(matches[1].snippet).toContain('第一章');
  });

  it('returns nothing for a blank query', () => {
    expect(findPdfTextMatches('anything', '   ')).toEqual([]);
  });

  it('stops at the limit so huge documents cannot flood the list', () => {
    expect(findPdfTextMatches('x '.repeat(50), 'x', 3)).toHaveLength(3);
  });
});
