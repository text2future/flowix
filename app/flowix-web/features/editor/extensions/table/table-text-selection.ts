import { Plugin, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

type Coordinates = { left: number; top: number };
type CoordinatePosition = ReturnType<EditorView['posAtCoords']>;

/** Resolve within the hit cell before ProseMirror creates a mouse selection. */
export function cellSafePosition(view: EditorView, coords: Coordinates, resolve: (coords: Coordinates) => CoordinatePosition): CoordinatePosition {
  const found = resolve(coords);
  if (!view.editable || !found) return found;
  const target = view.dom.ownerDocument.elementFromPoint?.(coords.left, coords.top);
  const cell = target?.closest('td, th');
  if (!(cell instanceof HTMLTableCellElement) || cell.closest('.ProseMirror') !== view.dom
    || !cell.closest('.markdown-table-rail')) return found;
  const cellRect = cell.getBoundingClientRect();
  if (!cellRect.width || !cellRect.height) return found;
  const $cell = view.state.doc.resolve(view.posAtDOM(cell, 0));
  let depth = $cell.depth;
  while (depth > 0 && !['cell', 'header_cell'].includes($cell.node(depth).type.spec.tableRole ?? '')) depth--;
  if (!depth) return found;
  const start = $cell.start(depth);
  const end = $cell.end(depth);
  if (found.pos > start && found.pos < end) return found;

  // Pick the closest editable block in the clicked cell, then use the browser's
  // horizontal mapping within that block. Never let the fallback escape it.
  let nearest: { from: number; to: number; rect: DOMRect; distance: number } | null = null;
  $cell.node(depth).descendants((node, offset) => {
    if (!node.isTextblock) return true;
    const from = start + offset + 1;
    const dom = view.nodeDOM(from - 1);
    if (!(dom instanceof HTMLElement)) return false;
    const rect = dom.getBoundingClientRect();
    const distance = Math.max(rect.top - coords.top, 0, coords.top - rect.bottom);
    if (!nearest || distance < nearest.distance) nearest = { from, to: from + node.content.size, rect, distance };
    return false;
  });
  const block = nearest as { from: number; to: number; rect: DOMRect; distance: number } | null;
  if (!block) return found;
  const x = Math.max(block.rect.left + 1, Math.min(coords.left, block.rect.right - 1));
  const y = Math.max(block.rect.top + 1, Math.min(coords.top, block.rect.bottom - 1));
  const hit = resolve({ left: x, top: y });
  const pos = hit && hit.pos >= block.from && hit.pos <= block.to
    ? hit.pos : coords.left < block.rect.left ? block.from : block.to;
  return { ...found, pos, inside: block.from - 1 };
}

/** Text gestures stay separate from view-only cell highlight decorations. */
export function createTableTextSelectionPlugin() {
  return new Plugin({
    view(view) {
      const original = view.posAtCoords;
      const resolve = (coords: Coordinates) => original.call(view, coords);
      const wrapped = (coords: Coordinates) => cellSafePosition(view, coords, resolve);
      view.posAtCoords = wrapped;
      return { destroy() { if (view.posAtCoords === wrapped) view.posAtCoords = original; } };
    },
    props: {
      // prosemirror-tables' handleTripleClick selects a whole cell. Handle the
      // textblock first, matching the editor's ordinary paragraph selection.
      handleTripleClickOn(view, pos, node, nodePos, event) {
        if (event.button !== 0) return false;
        const cellRole = node.type.spec.tableRole;
        if (cellRole === 'cell' || cellRole === 'header_cell') {
          // Padding/empty-space clicks may report the cell rather than its
          // paragraph. Resolve the closest textblock instead of falling back
          // to prosemirror-tables' whole-cell selection.
          const near = TextSelection.near(view.state.doc.resolve(
            Math.max(nodePos + 1, Math.min(pos, nodePos + node.nodeSize - 1)),
          ));
          if (near.$from.parent.inlineContent
            && near.from > nodePos && near.to < nodePos + node.nodeSize) {
            view.focus();
            view.dispatch(view.state.tr.setSelection(TextSelection.create(
              view.state.doc, near.$from.start(), near.$from.end(),
            )).setMeta('pointer', true));
          }
          return true;
        }
        if (!node.inlineContent) return false;
        const $node = view.state.doc.resolve(nodePos);
        for (let depth = $node.depth; depth > 0; depth -= 1) {
          const role = $node.node(depth).type.spec.tableRole;
          if (role !== 'cell' && role !== 'header_cell') continue;
          view.focus();
          view.dispatch(view.state.tr.setSelection(TextSelection.create(
            view.state.doc, nodePos + 1, nodePos + 1 + node.content.size,
          )).setMeta('pointer', true));
          return true;
        }
        return false;
      },
    },
  });
}
