import type { Extensions } from '@tiptap/core';

import Frontmatter from '../extensions/frontmatter/frontmatter';
import { createNoteReferenceExtension } from '@features/editor/extensions/note-link';
import { NoteMention, WikiNoteMention, ChineseWikiNoteMention } from '@features/editor/extensions/note-mention';
import { NoteMentionContext } from '@features/editor/extensions/note-mention/note-mention-context';
import { TagMention } from '@features/editor/extensions/tag-mention';
import { BlockGapCursor } from '../extensions/block-gap-cursor/block-gap-cursor';
import { EditorFirstBlockMark } from '../extensions/editor-first-block-mark/editor-first-block-mark';
import { EditorListSpacing } from '@features/editor/extensions/lists/list-spacing';
import { HorizontalRuleBackspace } from '@features/editor/extensions/horizontal-rule-backspace/horizontal-rule-backspace';
import { StableCaret } from '@features/editor/extensions/stable-caret/stable-caret';
import type { ResolvedExtensionContext } from './extension-context';

/**
 * Per-document chrome: frontmatter, cross-note references, gap-cursor and caret
 * behaviour. Everything here needs the document identity, which is why the group
 * takes the resolved context rather than a bare options bag.
 */
export function createChromeExtensions({
  context,
  getContext,
  getAttachmentNotebookId,
}: ResolvedExtensionContext): Extensions {
  return [
    Frontmatter.configure({
      propertyTargetId: context.propertyTargetId,
      onPropertyAreaHoverChange: context.onPropertyAreaHoverChange,
      onViewSourceMode: context.onViewSourceMode,
      getAttachmentNotebookId,
    }),
    // Note references serialize same-notebook links without a notebook key, so
    // the node needs the notebook that owns this document.
    createNoteReferenceExtension('document', {
      getLinkContext: context.getLinkContext,
      getOwnerNotebookId: getAttachmentNotebookId,
      getDocumentPath: () => getContext().documentPath ?? getContext().ownerPath,
    }),
    NoteMentionContext.configure({ getNotebookId: getAttachmentNotebookId }),
    NoteMention,
    WikiNoteMention,
    ChineseWikiNoteMention,
    TagMention,
    BlockGapCursor,
    EditorFirstBlockMark,
    EditorListSpacing,
    HorizontalRuleBackspace,
    StableCaret,
  ];
}
