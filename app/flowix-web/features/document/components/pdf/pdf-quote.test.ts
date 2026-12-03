import { describe, expect, it } from 'vitest';
import { resolveDocumentRelativeHref } from '@/lib/document-relative-path';
import { buildPdfQuote, hasQuotableText } from './pdf-quote';

describe('PDF wiki links', () => {
  it('builds a wiki link with a page anchor', () => {
    const link = buildPdfQuote({ text: '浮力等于排开液体的重力', filePath: '/notes/物理/report.pdf', page: 3 });
    expect(link).toBe('[[/notes/物理/report.pdf#page=3]]');
  });

  it('clamps invalid pages to 1', () => {
    expect(buildPdfQuote({ filePath: 'a.pdf', page: 0 })).toBe('[[a.pdf#page=1]]');
    expect(buildPdfQuote({ filePath: 'a.pdf', page: 12.4 })).toBe('[[a.pdf#page=12]]');
  });

  it('escapes wiki-hostile characters in the path while keeping the anchor', () => {
    const link = buildPdfQuote({ filePath: '/notes/物#理 100%/report.pdf', page: 2 });
    expect(link).toBe('[[/notes/物%23理 100%25/report.pdf#page=2]]');
  });

  it('resolves back to the original absolute path and page when clicked', () => {
    const link = buildPdfQuote({ filePath: '/notes/教研与复盘/会员流程.pdf', page: 5 });
    const inner = link.slice(2, -2);
    const target = resolveDocumentRelativeHref(inner, '/notes/任意目录/某篇笔记.md');
    expect(target?.path).toBe('/notes/教研与复盘/会员流程.pdf');
    expect(target?.anchor).toBe('page=5');
  });

  it('detects quotable text', () => {
    expect(hasQuotableText(' some text ')).toBe(true);
    expect(hasQuotableText('   \n  ')).toBe(false);
    expect(hasQuotableText(null)).toBe(false);
  });
});
