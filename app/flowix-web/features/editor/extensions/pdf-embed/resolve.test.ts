import { describe, expect, it } from 'vitest';
import {
  matchPdfEmbedAtStart,
  parsePdfEmbedParams,
  parsePdfEmbedTarget,
  pdfEmbedSpans,
  serializePdfEmbed,
} from './resolve';

describe('PDF embed syntax', () => {
  it('parses page and height params', () => {
    expect(parsePdfEmbedParams('page=3&height=400')).toEqual({ page: 3, height: 400 });
    expect(parsePdfEmbedParams('#page=12')).toEqual({ page: 12, height: 320 });
    expect(parsePdfEmbedParams('')).toEqual({ page: 1, height: 320 });
    expect(parsePdfEmbedParams('page=0&height=-5')).toEqual({ page: 1, height: 320 });
    expect(parsePdfEmbedParams('page=abc&height=99999')).toEqual({ page: 1, height: 1200 });
    expect(parsePdfEmbedParams('height=60')).toEqual({ page: 1, height: 120 });
  });

  it('parses PDF wiki targets only', () => {
    expect(parsePdfEmbedTarget('report.pdf#page=3&height=400')).toEqual({
      href: 'report.pdf', page: 3, height: 400,
    });
    expect(parsePdfEmbedTarget('docs/a%20b.PDF#page=2')).toEqual({
      href: 'docs/a b.PDF', page: 2, height: 320,
    });
    expect(parsePdfEmbedTarget('note')).toBeNull();
    expect(parsePdfEmbedTarget('image.png')).toBeNull();
  });

  it('matches embeds at the start of a source string', () => {
    expect(matchPdfEmbedAtStart('![[report.pdf#page=3]] tail')).toEqual({
      raw: '![[report.pdf#page=3]]', target: 'report.pdf#page=3',
    });
    expect(matchPdfEmbedAtStart('![[note]]')).toBeNull();
    expect(matchPdfEmbedAtStart('[[report.pdf]]')).toBeNull();
  });

  it('finds all embed spans', () => {
    const source = 'before ![[a.pdf#page=2]] mid\n![[b.pdf#page=5&height=200]] after';
    const spans = pdfEmbedSpans(source);
    expect(spans).toHaveLength(2);
    expect(spans[0].target).toEqual({ href: 'a.pdf', page: 2, height: 320 });
    expect(source.slice(spans[1].start, spans[1].end)).toBe('![[b.pdf#page=5&height=200]]');
  });

  it('serializes canonical syntax', () => {
    expect(serializePdfEmbed('report.pdf', 3, 400)).toBe('![[report.pdf#page=3&height=400]]');
    expect(serializePdfEmbed('report.pdf', 0, -1)).toBe('![[report.pdf#page=1&height=320]]');
    expect(serializePdfEmbed('report.pdf', 2, 60)).toBe('![[report.pdf#page=2&height=120]]');
    expect(serializePdfEmbed('report.pdf', 2, 5000)).toBe('![[report.pdf#page=2&height=1200]]');
  });
});
