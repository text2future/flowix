/**
 * DOM plumbing shared by the frontmatter property node view.
 *
 * The node view owns ProseMirror state; everything here is plain DOM so it can
 * be read and tested without an editor instance.
 */

export function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export const EDITOR_EDITABILITY_CHANGE_EVENT = 'flowix:editor-editability-change';

/** In-flight pointer reorder of one property row. */
export type PropertyPointerDrag = {
  pointerId: number;
  startX: number;
  startY: number;
  list: HTMLElement;
  sourceRow: HTMLElement;
  sourceIcon: HTMLElement;
  sourcePropertyKey: string;
  sourceNextSibling: ChildNode | null;
  sourceDetached: boolean;
  active: boolean;
  targetRow: HTMLElement | null;
  placement: 'before' | 'after' | null;
  placeholder: HTMLElement | null;
};
