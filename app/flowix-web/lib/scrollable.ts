/**
 * Nearest vertically scrollable element at or below `element`.
 *
 * The editor is mounted inside `OverlayScrollbar`, whose own scroll container is
 * not the element the component holds a ref to — it is one of the descendants.
 * Walking the tree is cheaper than threading a second ref through every consumer
 * (external-content restore, Enter auto-scroll, view recovery) and stays correct
 * when the scrollbar wrapper changes its internal DOM.
 */
export function findScrollable(element: Element): HTMLElement | null {
  const style = window.getComputedStyle(element);
  if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
    return element as HTMLElement;
  }
  for (const child of Array.from(element.children)) {
    const found = findScrollable(child);
    if (found) return found;
  }
  return null;
}
