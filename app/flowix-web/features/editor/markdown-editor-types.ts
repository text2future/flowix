import type { DocumentResourceContext } from '@/lib/document-resource-context';
import type { EditorImageContext } from './editor-image-source';
import type { Editor } from '@tiptap/core';
import type { ReactNode } from 'react';
import type { EditorLinkContext } from '@features/editor/editor-link-resolution';
import type { ClipboardSnapshot } from '@features/editor/extensions/paste-rules/clipboard';
import type { SearchPanelControlProps } from './use-search-panel-state';

export type MarkdownEditorProps = SearchPanelControlProps & {
  /** Absolute or notebook-relative path of the note owning editor uploads. */
  ownerPath?: string;
  /** Read the current path when an upload starts, including after a rename. */
  getAttachmentContext?: () => DocumentResourceContext;
  propertyTargetId?: string;
  onPropertyAreaHoverChange?: (hovered: boolean) => void;
  onViewSourceMode?: () => void;
  transitionId?: number | null;
  content: string;
  editable?: boolean;
  /** The document host routes Find when the editor body does not own focus. */
  findManagedByDocument?: boolean;
  placeholder?: string;
  onChange?: (markdown: string) => void;
  /** Schedule capture on the owning document clock, without serializing on input. */
  onDirty?: () => void;
  className?: string;
  onEditorScroll?: (scrollTop: number) => void;
  autoFocus?: boolean;
  onBeforeCreate?: (editor: Editor) => void;
  onEditingFinished?: () => void;
  /** Move focus from the first editable body block to the title. */
  onFocusTitle?: () => void;
  /** Append the first editable body line to the existing title. */
  /** Return false when the title update was refused; the body block is then preserved. */
  onAppendToTitle?: (title: string) => void | boolean | Promise<boolean>;
  /**
   * Navigation context for in-content links: relative path hrefs resolve
   * against `documentPath` and route through `openLocalPath` (supplied by the
   * document layer). Omitted contexts fall back to the historic web opener.
   */
  linkContext?: EditorLinkContext;
  imageContext?: EditorImageContext;
  /** Content in the document scroller that stays outside ProseMirror. */
  header?: ReactNode;
  /**
   * 宿主列标识。提供时编辑器实例在该列内常驻：文档切换只换内容与挂载点，
   * 不重建 Editor（省掉扩展集、schema、plugin 与 plugin view 的重建）。
   * 不提供时保持「每次挂载新建、卸载销毁」的原行为。
   */
  residentKey?: string;
  /** 当前文档标识；常驻实例据此判断是否需要 setContent。 */
  documentKey?: string;
}

export interface PendingExternalContent {
  content: string;
  localEditVersion: number;
}

export interface MarkdownEditorHandle {
  flushPendingChanges: () => string | null;
  openFind?: () => boolean;
  commitPropertyDraft?: () => void;
  getCurrentMarkdown: () => string;
  revealSourceLocation?: (location: { line: number; column?: number }) => { clamped: boolean } | null;
  revealSourceAnchor?: (anchor: string) => boolean | null;
  /** Reveal a GitHub-slug heading anchor in the rich text view (scroll only). */
  revealHeadingAnchor?: (anchor: string) => boolean | null;
  focusStart?: () => void;
  moveTitleToBody?: (trailingContent: string) => void;
  pasteToBody?: (snapshot: ClipboardSnapshot) => boolean;
}
