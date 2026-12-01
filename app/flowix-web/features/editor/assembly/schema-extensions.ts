import type { Extensions } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import { AsteriskOnlyBold } from '@features/editor/extensions/asterisk-only-bold/asterisk-only-bold';
import { LiteralUnderscoreStrong } from '@features/editor/extensions/literal-underscore-markdown/literal-underscore-markdown';
import { ImeEnterGuard } from '@features/editor/extensions/ime-enter-guard/ime-enter-guard';
import { FlowixOrderedList } from '../markdown-ordered-list';
import {
  HTMLStrongFallback,
  PreservedListItem,
  PreservedParagraph,
} from './render-nodes';
import { LegacyAdjacentStrongMarkdown, MarkdownEscape } from '../markdown-parser-core-extensions';

/** Preserve the desktop client's ++ underline syntax while accepting modern <u> markup. */
const desktopUnderlineTokenizer = Underline.config.markdownTokenizer;
const DesktopCompatibleUnderline = Underline.extend({
  renderMarkdown(node, helpers) {
    return `++${helpers.renderChildren(node)}++`;
  },
  markdownTokenizer: {
    name: 'underline',
    level: 'inline',
    start(src) {
      const legacy = src.indexOf('++');
      const html = src.toLowerCase().indexOf('<u>');
      if (legacy < 0) return html;
      return html < 0 ? legacy : Math.min(legacy, html);
    },
    tokenize(src, tokens, lexer) {
      const match = /^(\+\+)([\s\S]+?)(\+\+)/.exec(src);
      if (match) {
        const text = match[2].trim();
        return { type: 'underline', raw: match[0], text, tokens: lexer.inlineTokens(text) };
      }
      return desktopUnderlineTokenizer?.tokenize?.(src, tokens, lexer);
    },
  },
});

/**
 * Schema-defining nodes and marks that are also Markdown grammar.
 *
 * These are the extensions the parser and the serializer both depend on, so this
 * group is what defines the document model. StarterKit is narrowed here: every
 * disabled entry has a Flowix replacement registered in the same group or the
 * next one down.
 */
export function createSchemaExtensions(): Extensions {
  return [
    ImeEnterGuard,
    StarterKit.configure({
      heading: { levels: [1, 2, 3, 4] },
      dropcursor: false,
      gapcursor: false,
      // BlockGapCursor provides input after closed blocks. A forced trailing
      // node would recreate the empty line the user just removed.
      trailingNode: false,
      link: false,
      codeBlock: false,
      paragraph: false,
      listItem: false,
      orderedList: false,
      // Registered below as an asterisk-only mark: the stock underscore rules
      // would eat `__pycache__` and other identifiers.
      bold: false,
      underline: false,
    }),
    DesktopCompatibleUnderline,
    AsteriskOnlyBold,
    LiteralUnderscoreStrong,
    PreservedParagraph,
    PreservedListItem,
    FlowixOrderedList,
    MarkdownEscape,
    HTMLStrongFallback,
    LegacyAdjacentStrongMarkdown,
  ];
}
