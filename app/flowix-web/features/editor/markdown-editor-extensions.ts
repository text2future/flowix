import type { Extensions } from '@tiptap/core';

import { CodeBlockShikiBase } from '@features/editor/extensions/codeblock-shiki/codeblock-shiki-base';
import { createSchemaExtensions } from './assembly/schema-extensions';
import { createBlockMediaExtensions } from './assembly/block-media-extensions';
import { createMarkdownExtensions } from './assembly/markdown-extensions';
import { createChromeExtensions } from './assembly/chrome-extensions';
import { createInteractionExtensions } from './assembly/interaction-extensions';
import { resolveExtensionContext } from './assembly/extension-context';
import type { MarkdownEditorExtensionContext } from './assembly/extension-context';

export type { MarkdownEditorExtensionContext };

export { serializeEditorMarkdown } from './assembly/serialize';

/**
 * Full interactive editor registry; parser specs are shared through pure
 * Markdown modules.
 *
 * Event handling follows extension **priority** (gap input normalization 1200 >
 * slash menu 1150 > managed paste and the divider Backspace crossing 1100 >
 * editing handlers such as TabCharacter 1000 > gap navigation 50), while
 * document parsing and schema construction follow this **array order**.
 *
 * The five groups below are spread in place, so a group's position here is what
 * pins its members' relative order. Reordering the groups, or moving a member
 * between them, is never cosmetic — `markdown-editor-extensions.test.ts` locks
 * the resulting sequence.
 */
export function createMarkdownEditorExtensions(
  context: MarkdownEditorExtensionContext,
  codeBlockExtension = CodeBlockShikiBase,
): Extensions {
  const resolved = resolveExtensionContext(context);
  return [
    ...createSchemaExtensions(),
    ...createBlockMediaExtensions(resolved, codeBlockExtension),
    ...createMarkdownExtensions(resolved),
    ...createChromeExtensions(resolved),
    ...createInteractionExtensions(resolved),
  ];
}
