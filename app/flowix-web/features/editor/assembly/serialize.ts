import type { Editor } from '@tiptap/core';
import type { JSONContent } from '@tiptap/core';

import { getDocumentResourceSnapshot } from '@features/document/public/resource-context';
import { notebookForPath } from '@/lib/path';
import {
  documentRelativeHref,
  resolveDocumentRelativeHref,
  resolvePhysicalDocumentPath,
} from '@/lib/document-relative-path';
import { decodeStorageKey } from '@features/editor/extensions/attachment-link/utils';
import { isRuntimeAssetHref } from '@/lib/asset-markdown';
import { normalizeNoteReferenceDocument } from '../extensions/note-link/note-reference-path';
import { markAmbiguousBoldRunsAsHtml } from './render-nodes';

/**
 * Editor state → on-disk Markdown.
 *
 * Three passes in a fixed order: note-reference normalization (notebook keys,
 * relative targets), attachment destination rewriting (authored links → paths
 * relative to this document), then the ambiguous-bold escape hatch. All three
 * are pure JSON transforms; only the final `serialize` touches the schema.
 */
export function serializeEditorMarkdown(editor: Editor, documentPath?: string): string {
  const snapshot = getDocumentResourceSnapshot();
  let document = normalizeNoteReferenceDocument(editor.getJSON(), {
    ...snapshot, documentPath: documentPath ?? '',
    notebookId: documentPath ? notebookForPath(documentPath, snapshot.roots)?.id : undefined,
  });
  if (documentPath) {
    const { roots } = snapshot;
    const owner = notebookForPath(documentPath, roots);
    if (owner) {
      document = normalizeAttachmentDestinations(document, documentPath, owner.id, roots);
    }
  }
  const json = markAmbiguousBoldRunsAsHtml(document);
  if (!editor.markdown) {
    // Falling back to `editor.getMarkdown()` would re-enter this function:
    // markdown-editor.tsx points getMarkdown at serializeEditorMarkdown. An
    // editor without the Markdown extension is a wiring bug, so fail loudly
    // instead of recursing into a stack overflow.
    throw new Error(
      'serializeEditorMarkdown: editor is missing the Markdown extension',
    );
  }
  return editor.markdown.serialize(json);
}

function normalizeAttachmentDestinations(
  node: JSONContent,
  documentPath: string,
  notebookId: string,
  roots: readonly { id: string; path: string }[],
): JSONContent {
  let attrs = node.attrs;
  if (attrs && ['image', 'videoAttachment', 'fileAttachment'].includes(node.type ?? '')) {
    const sourceKey = node.type === 'fileAttachment' ? 'url' : 'src';
    const authored = typeof attrs[sourceKey] === 'string' ? attrs[sourceKey] as string : '';
    const storageKey = typeof attrs.storageKey === 'string' ? attrs.storageKey : '';
    const href = relativeHrefForOwnedPath(authored, storageKey, documentPath, notebookId, roots);
    if (href && href !== authored) attrs = { ...attrs, [sourceKey]: href };
  }
  const marks = node.marks?.map(mark => {
    if (mark.type !== 'link' || typeof mark.attrs?.href !== 'string') return mark;
    const href = relativeHrefForOwnedPath(mark.attrs.href, '', documentPath, notebookId, roots);
    return href && href !== mark.attrs.href ? { ...mark, attrs: { ...mark.attrs, href } } : mark;
  });
  const content = node.content?.map(child => normalizeAttachmentDestinations(child, documentPath, notebookId, roots));
  return {
    ...node,
    ...(attrs ? { attrs } : {}),
    ...(marks ? { marks } : {}),
    ...(content ? { content } : {}),
  };
}

function relativeHrefForOwnedPath(
  authoredHref: string,
  storageKey: string,
  documentPath: string,
  notebookId: string,
  roots: readonly { id: string; path: string }[],
): string | null {
  if (!authoredHref) return null;
  const runtimeAsset = isRuntimeAssetHref(authoredHref);
  let target = runtimeAsset
    ? resolvePhysicalDocumentPath(decodeStorageKey(authoredHref) ?? storageKey)
    : resolveDocumentRelativeHref(authoredHref, documentPath);

  if (!target && runtimeAsset) {
    const root = notebookForPath(documentPath, roots);
    const storagePath = decodeStorageKey(authoredHref) ?? storageKey;
    if (root && storagePath && !storagePath.startsWith('/') && !/^[a-z]:[\\/]/i.test(storagePath)) {
      target = resolvePhysicalDocumentPath(`${root.path.replace(/[\\/]+$/, '')}/${storagePath}`);
    }
  }

  if (!target || notebookForPath(target.path, roots)?.id !== notebookId) return null;
  return documentRelativeHref(target, documentPath);
}
