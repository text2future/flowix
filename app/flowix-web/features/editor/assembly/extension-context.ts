import type { Editor } from '@tiptap/core';

import { getDocumentResourceContext } from '@features/document/public/resource-context';
import type { DocumentResourceContext } from '@/lib/document-resource-context';
import type { EditorLinkContext } from '../editor-link-resolution';
import type { EditorImageContext } from '../editor-image-source';
import type { PropertyTargetIdSource } from '@features/document/public/frontmatter-editing-api';

/** Everything the editor instance passes into the extension registry. */
export interface MarkdownEditorExtensionContext {
  getLinkContext?: () => EditorLinkContext | undefined;
  getImageContext?: () => EditorImageContext | undefined;
  ownerPath?: string;
  getAttachmentContext?: () => DocumentResourceContext;
  /** 固定值或 getter：常驻编辑器跨文档存活时需要通过 getter 现取。 */
  propertyTargetId?: PropertyTargetIdSource;
  onPropertyAreaHoverChange?: (hovered: boolean) => void;
  onViewSourceMode?: () => void;
  onOpenComponentPicker?: (editor: Editor) => void;
  transitionId?: number | null;
  getPlaceholder: () => string;
}

/**
 * Context plus the two derived accessors every group needs.
 *
 * `getContext` and `getAttachmentNotebookId` are resolved once per editor so the
 * groups never re-derive them — with a resident editor the attachment context is
 * a live getter, and caching it per group would pin a stale document.
 */
export interface ResolvedExtensionContext {
  readonly context: MarkdownEditorExtensionContext;
  readonly getContext: () => DocumentResourceContext;
  readonly getAttachmentNotebookId: () => string | undefined;
}

export function resolveExtensionContext(
  context: MarkdownEditorExtensionContext,
): ResolvedExtensionContext {
  const getContext = context.getAttachmentContext
    ?? (() => getDocumentResourceContext(context.ownerPath));
  return {
    context,
    getContext,
    getAttachmentNotebookId: () => getContext().notebookId,
  };
}
