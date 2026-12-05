import { describe, expect, it } from 'vitest';
import { attrsFromWikiNoteLink, parseWikiNoteLinkAtStart, type NoteReferenceAttrs } from './note-reference-markdown';
import { hasAuthoredReferenceTitle, noteReferenceTitle, referenceTitleFromTarget } from './note-reference-title';

function wikiAttrs(source: string): NoteReferenceAttrs {
  return attrsFromWikiNoteLink(parseWikiNoteLinkAtStart(source)!);
}

describe('reference titles', () => {
  it.each([
    ['报告.pdf', '报告.pdf'],
    ['../数据库/.index.yaml', '数据库'],
    ['资料/任务.table.yaml', '任务'],
    ['页面.html', '页面'],
    ['a.md', 'a'],
    ['../%E6%95%B0%E6%8D%AE%E5%BA%93/.index.yaml', '数据库'],
  ])('%s → %s', (target, expected) => {
    expect(referenceTitleFromTarget(target)).toBe(expected);
  });
});

describe('note reference card titles', () => {
  it('drops the collection index suffix and shows the owning folder', () => {
    expect(noteReferenceTitle(wikiAttrs('[[../数据库/.index.yaml]]'))).toBe('数据库');
  });

  it('keeps an authored alias', () => {
    const attrs = wikiAttrs('[[../数据库/.index.yaml|我的数据库]]');
    expect(hasAuthoredReferenceTitle(attrs)).toBe(true);
    expect(noteReferenceTitle(attrs)).toBe('我的数据库');
  });

  it('treats the parser-echoed filename as the default, not as an alias', () => {
    expect(hasAuthoredReferenceTitle(wikiAttrs('[[../数据库/.index.yaml]]'))).toBe(false);
    expect(hasAuthoredReferenceTitle(wikiAttrs('[[./报告.pdf]]'))).toBe(false);
    expect(hasAuthoredReferenceTitle(wikiAttrs('[[./报告.pdf|季度报告]]'))).toBe(true);
  });

  it('derives a note title from the file path', () => {
    expect(noteReferenceTitle({ ...wikiAttrs('[[./目标]]'), relativePath: '资料/目标.md' })).toBe('目标');
  });
});
