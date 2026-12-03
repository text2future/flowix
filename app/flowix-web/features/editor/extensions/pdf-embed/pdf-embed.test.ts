import { type JSONContent } from '@tiptap/core';
import { MarkdownManager } from '@tiptap/markdown';
import { describe, expect, it } from 'vitest';
import { createMarkdownEditorExtensions } from '../../markdown-editor-extensions';

const manager = new MarkdownManager({
  extensions: createMarkdownEditorExtensions({ getPlaceholder: () => '' }),
  markedOptions: { gfm: true, breaks: true },
});

function parse(markdown: string): JSONContent {
  return manager.parse(markdown);
}

function findNodes(document: JSONContent, type: string): JSONContent[] {
  const found: JSONContent[] = [];
  const walk = (node: JSONContent) => {
    if (node.type === type) found.push(node);
    (node.content ?? []).forEach(walk);
  };
  walk(document);
  return found;
}

describe('PDF embed Markdown integration', () => {
  it('parses pdf embeds into pdfEmbed nodes', () => {
    const doc = parse('![[report.pdf#page=3&height=400]]');
    const nodes = findNodes(doc, 'pdfEmbed');
    expect(nodes).toHaveLength(1);
    expect(nodes[0].attrs).toMatchObject({ href: 'report.pdf', page: 3, height: 400 });
  });

  it('parses multiple embeds and keeps surrounding text', () => {
    const doc = parse('前 ![[a.pdf#page=2]] 后 ![[b.pdf#page=5&height=200]]');
    const nodes = findNodes(doc, 'pdfEmbed');
    expect(nodes).toHaveLength(2);
    expect(nodes.map(node => node.attrs?.href)).toEqual(['a.pdf', 'b.pdf']);
  });

  it('still parses ordinary wiki links as noteReference', () => {
    const doc = parse('[[一篇笔记]]');
    expect(findNodes(doc, 'noteReference')).toHaveLength(1);
    expect(findNodes(doc, 'pdfEmbed')).toHaveLength(0);
  });

  it('does not treat image embeds as pdf embeds', () => {
    const doc = parse('![[photo.png]]');
    expect(findNodes(doc, 'pdfEmbed')).toHaveLength(0);
  });

  it('round-trips serialization', () => {
    const source = '![[docs/a.pdf#page=7&height=260]]';
    const doc = parse(source);
    const rendered = manager.serialize(doc);
    expect(rendered).toContain('![[docs/a.pdf#page=7&height=260]]');
  });
});
