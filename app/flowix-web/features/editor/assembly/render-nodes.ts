import { renderNestedMarkdownContent } from '@tiptap/core';
import type { JSONContent } from '@tiptap/core';
import { ListItem } from '@tiptap/extension-list';
import { Extension } from '@tiptap/core';

import { isEmptyMarkdownPlaceholderOnly } from '../markdown-normalization';
import { MarkdownParagraph, MarkdownTaskItem } from '../markdown-parser-common-extensions';
import { tableNeedsHtml } from '../extensions/table/flowix-table';

type MarkdownRenderContext = {
  parentType?: string | null;
  index?: number;
  meta?: {
    parentAttrs?: {
      start?: number;
    };
  };
};

type MarkdownNodeLike = {
  type?: string;
  text?: string;
  content?: unknown;
};

const TABLE_CELL_PARENT_TYPES = new Set(['tableCell', 'tableHeader']);
const LIST_ITEM_PARENT_TYPES = new Set(['listItem', 'taskItem']);
export const EMPTY_PARAGRAPH_MARKDOWN = '&nbsp;';

function getParentType(ctx: MarkdownRenderContext): string {
  return ctx.parentType || '';
}

function isTableCellContext(ctx: MarkdownRenderContext): boolean {
  return TABLE_CELL_PARENT_TYPES.has(getParentType(ctx));
}

function isListItemLeadingParagraphContext(ctx: MarkdownRenderContext): boolean {
  return LIST_ITEM_PARENT_TYPES.has(getParentType(ctx)) && ctx.index === 0;
}

function shouldDropEmptyParagraph(ctx: MarkdownRenderContext): boolean {
  return isTableCellContext(ctx) || isListItemLeadingParagraphContext(ctx);
}

function renderEmptyParagraphMarkdown(ctx: MarkdownRenderContext): string {
  return shouldDropEmptyParagraph(ctx) ? '' : EMPTY_PARAGRAPH_MARKDOWN;
}

function isEmptyParagraphPlaceholderTextNode(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;

  const maybeNode = node as MarkdownNodeLike;
  return maybeNode.type === 'text' &&
    typeof maybeNode.text === 'string' &&
    isEmptyMarkdownPlaceholderOnly(maybeNode.text);
}

function isEmptyParagraphForMarkdown(content: unknown[], ctx: MarkdownRenderContext): boolean {
  if (content.length === 0) return true;
  return shouldDropEmptyParagraph(ctx) && content.every(isEmptyParagraphPlaceholderTextNode);
}

export const PreservedParagraph = MarkdownParagraph.extend({
  renderMarkdown(node, h, ctx: MarkdownRenderContext) {
    const content = Array.isArray(node.content) ? node.content : [];
    if (isEmptyParagraphForMarkdown(content, ctx)) {
      return renderEmptyParagraphMarkdown(ctx);
    }

    return h.renderChildren(content);
  },
});

/** Mark name used only while serializing ambiguous bold boundaries. */
export const HTMLStrongFallback = Extension.create({
  name: 'htmlStrongFallback',
  renderMarkdown: (node, h) => `<strong>${h.renderChildren(node)}</strong>`,
  markdownOptions: {
    htmlReopen: {
      open: '<strong>',
      close: '</strong>',
    },
  },
});

function isUnicodeLetterOrNumber(value: string | undefined): boolean {
  return !!value && /^[\p{L}\p{N}]$/u.test(value);
}

function isUnicodePunctuation(value: string | undefined): boolean {
  // Marked's delimiter rules treat both Unicode punctuation and symbols as
  // punctuation around a closing `**`. Symbols include currency signs,
  // copyright marks, and emoji, all of which can trigger the same ambiguity.
  return !!value && /^[\p{P}\p{S}]$/u.test(value);
}

function markIsBold(mark: { type?: string }): boolean {
  return mark.type === 'bold' || mark.type === 'htmlStrongFallback';
}

/**
 * CommonMark rejects `**text。**下一句` because the closing delimiter is
 * followed immediately by a letter. Convert only those bold runs to inline
 * HTML, which is standard Markdown and remains portable across parsers.
 */
export function markAmbiguousBoldRunsAsHtml(node: JSONContent): JSONContent {
  if (!Array.isArray(node.content)) return node;
  // HTML tables serialize native schema nodes, so Markdown-only marks must
  // never enter their subtrees (including nested tables).
  if (node.type === 'table' && tableNeedsHtml(node)) return node;

  const content = node.content.map(child => markAmbiguousBoldRunsAsHtml(child));
  if (node.type !== 'paragraph' && node.type !== 'heading') {
    return content.every((child, index) => child === node.content![index])
      ? node
      : { ...node, content };
  }

  let nextContent = content;
  let changed = content.some((child, index) => child !== node.content![index]);
  let index = 0;
  while (index < nextContent.length) {
    const child = nextContent[index];
    if (child.type !== 'text' || !child.marks?.some(markIsBold)) {
      index += 1;
      continue;
    }

    const runStart = index;
    while (
      index + 1 < nextContent.length
      && nextContent[index + 1].type === 'text'
      && nextContent[index + 1].marks?.some(markIsBold)
    ) {
      index += 1;
    }

    const lastText = nextContent[index].text ?? '';
    const followingText = nextContent[index + 1]?.type === 'text'
      ? nextContent[index + 1].text ?? ''
      : '';
    const lastCharacters = Array.from(lastText);
    const lastCharacter = lastCharacters[lastCharacters.length - 1];
    const followingCharacter = Array.from(followingText)[0];
    const isAmbiguous = isUnicodePunctuation(lastCharacter)
      && isUnicodeLetterOrNumber(followingCharacter);

    if (isAmbiguous) {
      for (let runIndex = runStart; runIndex <= index; runIndex += 1) {
        const runChild = nextContent[runIndex];
        const marks = runChild.marks;
        if (!marks?.some(mark => mark.type === 'bold')) continue;
        if (nextContent === content) nextContent = [...content];
        nextContent[runIndex] = {
          ...runChild,
          marks: marks.map(mark => (
            mark.type === 'bold' ? { ...mark, type: 'htmlStrongFallback' } : mark
          )),
        };
        changed = true;
      }
    }

    index += 1;
  }

  return changed ? { ...node, content: nextContent } : node;
}

function isEmptyParagraphNode(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;

  const maybeNode = node as { type?: string; content?: unknown };
  if (maybeNode.type !== 'paragraph') return false;
  if (!Array.isArray(maybeNode.content) || maybeNode.content.length === 0) return true;
  return maybeNode.content.every(isEmptyParagraphPlaceholderTextNode);
}

export const PreservedListItem = ListItem.extend({
  renderMarkdown(node, h, ctx) {
    const content = Array.isArray(node.content) ? node.content : [];

    if (content.length === 1 && isEmptyParagraphNode(content[0])) {
      if (ctx?.parentType === 'orderedList') {
        const start = ctx.meta?.parentAttrs?.start || 1;
        return `${start + ctx.index}. ${EMPTY_PARAGRAPH_MARKDOWN}`;
      }

      return '-';
    }

    const start = ctx?.meta?.parentAttrs?.start || 1;
    const prefix = ctx?.parentType === 'orderedList' ? `${start + ctx.index}. ` : '- ';
    // Match continuation indentation to the marker width, including multi-digit
    // numbers. Fixed two-space serialization corrupts nested code on reload.
    const indent = ' '.repeat(prefix.length);
    const first = h.renderChildren([content[0]]);
    let output = prefix + first.split('\n').join(`\n${indent}`);
    content.slice(1).forEach((child, index) => {
      const rendered = h.renderChild?.(child, index + 1) ?? h.renderChildren([child]);
      if (rendered === undefined || rendered === null) return;
      const nested = rendered.split('\n').map(line => indent + line).join('\n');
      output += child.type === 'paragraph' ? `\n\n${nested}` : `\n${nested}`;
    });
    return output;
  },
});

export const PreservedTaskItem = MarkdownTaskItem.extend({
  renderMarkdown(node, h) {
    const checkedChar = node.attrs?.checked ? 'x' : ' ';
    const prefix = `- [${checkedChar}] `;
    const content = Array.isArray(node.content) ? node.content : [];

    if (!isEmptyParagraphNode(content[0])) {
      return renderNestedMarkdownContent(node, h, prefix);
    }

    const nestedContent = content.slice(1);
    let output = nestedContent.length === 0 ? `${prefix}${EMPTY_PARAGRAPH_MARKDOWN}` : prefix;

    nestedContent.forEach((child, index) => {
      const childContent = h.renderChild?.(child, index + 1) ?? h.renderChildren([child]);
      if (childContent === undefined || childContent === null) return;

      const indentedChild = childContent
        .split('\n')
        .map(line => h.indent(line || ''))
        .join('\n');

      output += child.type === 'paragraph' ? `\n\n${indentedChild}` : `\n${indentedChild}`;
    });

    return output;
  },
});
