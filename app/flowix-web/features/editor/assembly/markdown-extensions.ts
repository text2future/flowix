import type { Extensions } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { Markdown } from '@tiptap/markdown';
import Placeholder from '@tiptap/extension-placeholder';

import { Tag } from '@features/editor/extensions/tag/tag';
import MarkdownPaste from '@features/editor/extensions/markdown-paste/markdown-paste';
import ManagedPasteRules from '@features/editor/extensions/paste-rules';
import { getDocumentResourceSnapshot } from '@features/document/public/resource-context';
import { GuardedTaskList } from '../markdown-parser-common-extensions';
import { PreservedTaskItem } from './render-nodes';
import type { ResolvedExtensionContext } from './extension-context';

/**
 * Markdown grammar plus the paste pipeline.
 *
 * Order matters twice here: `Markdown` must come after the node overrides it
 * serializes, and `MarkdownPaste` after `ManagedPasteRules` so the managed rules
 * see the raw clipboard slice first.
 */
export function createMarkdownExtensions({
  context,
  getContext,
  getAttachmentNotebookId,
}: ResolvedExtensionContext): Extensions {
  return [
    GuardedTaskList,
    PreservedTaskItem.configure({ nested: true }),
    Markdown.configure({ markedOptions: { gfm: true, breaks: true } }),
    Placeholder.configure({
      showOnlyCurrent: true,
      // Node selections have no text caret, so suppress the placeholder on
      // the empty paragraph immediately before a selected media node.
      placeholder: ({ editor, node, pos }) => {
        const selection = editor.state.selection;
        if (
          selection instanceof NodeSelection &&
          selection.from === pos + node.nodeSize
        ) {
          return '';
        }
        return context.getPlaceholder();
      },
    }),
    Tag,
    ManagedPasteRules.configure({
      getContext,
      getLinkContext: (documentPath) => documentPath ? {
        ...getDocumentResourceSnapshot(), documentPath, notebookId: getAttachmentNotebookId(),
      } : undefined,
    }),
    MarkdownPaste,
  ];
}
