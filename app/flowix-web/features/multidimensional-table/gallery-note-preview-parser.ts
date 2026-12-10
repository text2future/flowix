import type { JSONContent } from '@tiptap/core';
import { marked } from 'marked';

type PreviewToken = { type: string; [key: string]: unknown };

function inline(tokens: PreviewToken[] = []): JSONContent[] {
  const output: JSONContent[] = [];
  for (const token of tokens) {
    if (token.type === 'text' || token.type === 'escape') {
      const children = Array.isArray(token.tokens) ? inline(token.tokens as PreviewToken[]) : [];
      if (children.length) output.push(...children);
      else if (typeof token.text === 'string') output.push({ type: 'text', text: token.text });
      continue;
    }
    if (token.type === 'strong' || token.type === 'em' || token.type === 'del' || token.type === 'codespan') {
      const mark = token.type === 'strong' ? 'bold' : token.type === 'em' ? 'italic' : token.type === 'del' ? 'strike' : 'code';
      const children = typeof token.text === 'string' && !Array.isArray(token.tokens)
        ? [{ type: 'text', text: token.text } as JSONContent]
        : inline((token.tokens as PreviewToken[] | undefined) ?? []);
      output.push(...children.map((child) => ({ ...child, marks: [...(child.marks ?? []), { type: mark }] })));
      continue;
    }
    if (token.type === 'br') { output.push({ type: 'hardBreak' }); continue; }
    if (typeof token.text === 'string' && !['html', 'image', 'link'].includes(token.type)) {
      output.push({ type: 'text', text: token.text });
    } else if (Array.isArray(token.tokens)) {
      output.push(...inline(token.tokens as PreviewToken[]));
    }
  }
  return output;
}

function blocks(tokens: PreviewToken[] = []): JSONContent[] {
  const output: JSONContent[] = [];
  for (const token of tokens) {
    if (token.type === 'heading') {
      output.push({ type: 'heading', attrs: { level: token.depth }, content: inline((token.tokens as PreviewToken[] | undefined) ?? []) });
    } else if (token.type === 'paragraph' || token.type === 'text') {
      const content = inline((token.tokens as PreviewToken[] | undefined) ?? []);
      if (content.length) output.push({ type: 'paragraph', content });
    } else if (token.type === 'blockquote') {
      output.push({ type: 'blockquote', content: blocks((token.tokens as PreviewToken[] | undefined) ?? []) });
    } else if (token.type === 'list') {
      const items = (token.items as PreviewToken[] | undefined) ?? [];
      output.push({
        type: token.ordered ? 'orderedList' : 'bulletList',
        content: items.map((item) => ({
          type: item.task ? 'taskItem' : 'listItem',
          ...(item.task ? { attrs: { checked: Boolean(item.checked) } } : {}),
          content: blocks((item.tokens as PreviewToken[] | undefined) ?? []),
        })),
      });
    } else if (token.type === 'code') {
      output.push({ type: 'codeBlock', content: [{ type: 'text', text: typeof token.text === 'string' ? token.text : '' }] });
    } else if (token.type === 'hr') {
      output.push({ type: 'horizontalRule' });
    } else if (token.type === 'table') {
      const cell = (value: PreviewToken) => ({ type: 'tableCell', content: [{ type: 'paragraph', content: inline((value.tokens as PreviewToken[] | undefined) ?? []) }] });
      const header = (token.header as PreviewToken[] | undefined) ?? [];
      const rows = (token.rows as PreviewToken[][] | undefined) ?? [];
      output.push({ type: 'table', content: [
        { type: 'tableRow', content: header.map((value) => ({ ...cell(value), type: 'tableHeader' })) },
        ...rows.map((row) => ({ type: 'tableRow', content: row.map(cell) })),
      ] });
    }
  }
  return output;
}

/** Parse the safe, common GFM blocks used in gallery note previews. */
export function parseNotePreview(markdown: string): JSONContent {
  const withoutBom = markdown.replace(/^\uFEFF/, '');
  const frontmatter = /^---[\t ]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[\t ]*(?:\r?\n|$)/.exec(withoutBom);
  const content = frontmatter ? withoutBom.slice(frontmatter[0].length)
    : /^---[\t ]*\r?\n/.test(withoutBom) ? '' : withoutBom;
  const prefix = content.slice(0, 8192).replace(/[\uD800-\uDBFF]$/, '').replace(/<!--[\s\S]*?-->/g, '');
  return { type: 'doc', content: blocks(marked.lexer(prefix) as PreviewToken[]) };
}
