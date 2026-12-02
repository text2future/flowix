import { Node } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import { CellSelection, TableMap } from '@tiptap/pm/tables';
import { AllSelection, Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { isValidBlockGap } from '../block-gap-cursor/block-gap-cursor';
import { FrontmatterPropertyNodeView } from '@features/editor/extensions/frontmatter/frontmatter-node-view';
import { updateVisibleFrontmatterProperty } from '@features/document/public/frontmatter-model-api';
import { resolvePropertyPreset } from '@features/document/public/property-model-api';
import { getPropertyPresets } from '@features/properties/public/preset-api';
import { frontmatterMarkdownSpec } from './frontmatter-markdown';
import { resolvePropertyTargetId, type PropertyTargetIdSource } from '@features/document/public/frontmatter-editing-api';

const Frontmatter = Node.create({
  name: 'frontmatter',
  priority: 1000,
  group: 'block',
  defining: true,
  selectable: false,
  draggable: false,
  content: '',

  addOptions() {
    return {
      propertyTargetId: undefined as PropertyTargetIdSource,
      onPropertyAreaHoverChange: undefined as ((hovered: boolean) => void) | undefined,
      onViewSourceMode: undefined as (() => void) | undefined,
      getAttachmentNotebookId: undefined as (() => string | undefined) | undefined,
    };
  },

  addAttributes() {
    return {
      yamlContent: {
        default: '',
        rendered: false,
      },
    };
  },

  addNodeView() {
    return ({ node, view, getPos }) => new FrontmatterPropertyNodeView(
      node,
      this.editor,
      view,
      getPos,
      this.options.propertyTargetId,
      this.options.onViewSourceMode,
      this.options.getAttachmentNotebookId,
      this.options.onPropertyAreaHoverChange,
    );
  },

  addKeyboardShortcuts() {
    return {
      'Mod-a': () => selectEditableDocumentContent(this.editor),
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('frontmatter-add-first-property'),
        view: (view) => {
          const handleAddProperty = (event: Event) => {
            const detail = (event as CustomEvent<{ propertyTargetId?: string; presetKey?: string }>).detail;
            const targetId = resolvePropertyTargetId(this.options.propertyTargetId);
            if (!targetId || detail?.propertyTargetId !== targetId || !view.editable) return;
            if (view.state.doc.firstChild?.type.name === this.name) return;
            if (!detail?.presetKey) return;
            const preset = resolvePropertyPreset(detail.presetKey, getPropertyPresets());
            if (!preset) return;
            const yamlContent = updateVisibleFrontmatterProperty('', null, preset.key, '', preset.kind);
            view.dispatch(view.state.tr.insert(0, view.state.schema.nodes.frontmatter.create({ yamlContent })));
          };
          window.addEventListener('flowix:add-property', handleAddProperty);
          return { destroy: () => window.removeEventListener('flowix:add-property', handleAddProperty) };
        },
      }),
      new Plugin({
        key: new PluginKey('frontmatter-protection'),
        appendTransaction: (_transactions, _oldState, newState) => {
          const firstNode = newState.doc.firstChild;
          if (firstNode?.type.name !== this.name) return null;
          const selection = newState.selection;
          if (selection instanceof GapCursor && selection.from < firstNode.nodeSize) {
            // Properties are a protected prefix, not a body insertion boundary.
            // Keep a collapsed cursor at the body start rather than selecting
            // the whole body through the select-all recovery path below.
            const $bodyStart = newState.doc.resolve(firstNode.nodeSize);
            return newState.tr.setSelection(isValidBlockGap($bodyStart)
              ? new GapCursor($bodyStart)
              : Selection.near($bodyStart, 1));
          }
          if (!selectionIncludesFrontmatter(selection, firstNode.nodeSize)) return null;

          return newState.tr.setSelection(
            createSelectionAfterFrontmatter(newState.doc, firstNode.nodeSize),
          );
        },
        filterTransaction: (transaction, state) => {
          if (!transaction.docChanged) return true;
          const currentFirstNode = state.doc.firstChild;
          if (currentFirstNode?.type.name !== this.name) return true;
          return transaction.doc.firstChild?.type.name === this.name;
        },
      }),
    ];
  },

  parseHTML() {
    return [{
      tag: 'div[data-type="frontmatter"]',
      getAttrs: (dom) => ({
        yamlContent: (dom as HTMLElement).getAttribute('data-yaml-content') ?? '',
      }),
    }];
  },

  renderHTML({ node }) {
    return [
      'div',
      {
        'data-type': 'frontmatter',
        'data-yaml-content': String(node.attrs.yamlContent ?? ''),
      },
    ];
  },

  ...frontmatterMarkdownSpec,

  renderMarkdown(node) {
    return `---\n${String(node.attrs?.yamlContent ?? '')}\n---\n`;
  },
});

type SelectAllProgress = {
  doc: ProseMirrorNode;
  selection: Selection;
  next: 'table' | 'document' | 'done';
};

const selectAllProgress = new WeakMap<Editor, SelectAllProgress>();
const trackedSelectAllEditors = new WeakSet<Editor>();

/**
 * Expand Mod+A from the active paragraph or table cell while keeping protected
 * YAML frontmatter outside the document-wide selection.
 */
export function selectEditableDocumentContent(editor: Editor): boolean {
  trackSelectAllProgress(editor);
  const { state } = editor;
  const documentSelection = createEditableDocumentSelection(state.doc);
  const previous = selectAllProgress.get(editor);

  // A cursor move or edit clears this progress. Each selection level therefore
  // advances only while the user keeps the range created by the prior Mod+A.
  if (previous && previous.doc === state.doc && selectionMatchesRange(state.selection, previous.selection)) {
    if (previous.next === 'done') return true;
    if (previous.next === 'document') {
      return dispatchSelection(editor, documentSelection, 'done');
    }

    const tableLocation = state.selection instanceof CellSelection
      ? findTableLocation(state.selection.$anchorCell)
      : state.selection instanceof TextSelection
        ? findTableLocation(state.selection.$from)
        : null;
    const wholeTableSelection = tableLocation
      ? createWholeTableSelection(state.doc, tableLocation)
      : null;
    return wholeTableSelection
      ? dispatchSelection(editor, wholeTableSelection, 'document')
      : dispatchSelection(editor, documentSelection, 'done');
  }

  const selection = state.selection;
  if (selectionMatchesRange(selection, documentSelection)) {
    return dispatchSelection(editor, documentSelection, 'done');
  }

  if (selection instanceof CellSelection) {
    const tableLocation = findTableLocation(selection.$anchorCell);
    const wholeTableSelection = tableLocation
      ? createWholeTableSelection(state.doc, tableLocation)
      : null;
    if (!tableLocation || !wholeTableSelection) {
      return dispatchSelection(editor, documentSelection, 'done');
    }
    if (selectionMatchesRange(selection, wholeTableSelection)) {
      return dispatchSelection(editor, documentSelection, 'done');
    }
    if (selection.$anchorCell.pos !== selection.$headCell.pos) {
      return dispatchSelection(editor, wholeTableSelection, 'document');
    }

    const cellTextSelection = createCellTextSelection(state.doc, tableLocation);
    if (cellTextSelection && !cellTextSelection.empty) {
      return dispatchSelection(editor, cellTextSelection, 'table');
    }
    const singleCellSelection = createSingleCellSelection(state.doc, tableLocation);
    const next = selectionMatchesRange(singleCellSelection, wholeTableSelection) ? 'document' : 'table';
    return dispatchSelection(editor, singleCellSelection, next);
  }

  if (selection instanceof TextSelection) {
    const fromCell = findTableLocation(selection.$from);
    const toCell = findTableLocation(selection.$to);
    if (fromCell && toCell && fromCell.tablePos === toCell.tablePos) {
      const wholeTableSelection = createWholeTableSelection(state.doc, fromCell);
      if (!wholeTableSelection) return dispatchSelection(editor, documentSelection, 'done');
      if (fromCell.cellPos !== toCell.cellPos) {
        return dispatchSelection(editor, wholeTableSelection, 'document');
      }

      const cellTextSelection = createCellTextSelection(state.doc, fromCell);
      if (cellTextSelection && selectionMatchesRange(selection, cellTextSelection)) {
        return dispatchSelection(editor, wholeTableSelection, 'document');
      }
      if (cellTextSelection && !cellTextSelection.empty) {
        return dispatchSelection(editor, cellTextSelection, 'table');
      }
      const singleCellSelection = createSingleCellSelection(state.doc, fromCell);
      const next = selectionMatchesRange(singleCellSelection, wholeTableSelection) ? 'document' : 'table';
      return dispatchSelection(editor, singleCellSelection, next);
    }

    const paragraphSelection = createParagraphTextSelection(state.doc, selection);
    if (paragraphSelection) {
      if (selectionMatchesRange(selection, paragraphSelection)) {
        return dispatchSelection(editor, documentSelection, 'done');
      }
      return dispatchSelection(editor, paragraphSelection, 'document');
    }
  }

  return dispatchSelection(editor, documentSelection, 'done');
}

type TableLocation = {
  cell: ProseMirrorNode;
  cellPos: number;
  table: ProseMirrorNode;
  tablePos: number;
};

function findTableLocation($pos: ResolvedPos): TableLocation | null {
  let cellDepth = -1;
  for (let depth = $pos.depth; depth > 0; depth -= 1) {
    const role = $pos.node(depth).type.spec.tableRole;
    if (role === 'cell' || role === 'header_cell') {
      cellDepth = depth;
      break;
    }
  }
  if (cellDepth < 0) return null;

  for (let depth = cellDepth - 1; depth > 0; depth -= 1) {
    if ($pos.node(depth).type.spec.tableRole === 'table') {
      return {
        cell: $pos.node(cellDepth),
        cellPos: $pos.before(cellDepth),
        table: $pos.node(depth),
        tablePos: $pos.before(depth),
      };
    }
  }
  return null;
}

function createCellTextSelection(doc: ProseMirrorNode, location: TableLocation): TextSelection | null {
  let from: number | null = null;
  let to: number | null = null;
  location.cell.descendants((node, offset) => {
    if (!node.isTextblock) return;
    const nodePos = location.cellPos + 1 + offset;
    if (from === null) from = nodePos + 1;
    to = nodePos + node.nodeSize - 1;
  });
  if (from === null || to === null) return null;
  // `between` 的返回类型是 `Selection`，但它只会产出 TextSelection。
  return TextSelection.between(doc.resolve(from), doc.resolve(to)) as TextSelection;
}

function createSingleCellSelection(doc: ProseMirrorNode, location: TableLocation): CellSelection {
  return CellSelection.create(doc, location.cellPos, location.cellPos);
}

function createWholeTableSelection(doc: ProseMirrorNode, location: TableLocation): CellSelection | null {
  const map = TableMap.get(location.table);
  if (!map.width || !map.height || !map.map.length) return null;
  const tableContentStart = location.tablePos + 1;
  return CellSelection.create(
    doc,
    tableContentStart + map.map[0],
    tableContentStart + map.map[map.map.length - 1],
  );
}

function createParagraphTextSelection(doc: ProseMirrorNode, selection: TextSelection): TextSelection | null {
  const { $from, $to } = selection;
  if ($from.parent !== $to.parent || $from.parent.type.name !== 'paragraph') return null;
  return TextSelection.create(doc, $from.start(), $from.end());
}

function selectionMatchesRange(selection: Selection, target: Selection): boolean {
  if (target instanceof CellSelection) {
    return selection instanceof CellSelection && selection.eq(target);
  }
  if (target instanceof AllSelection) return selection instanceof AllSelection;
  return selection instanceof TextSelection
    && target instanceof TextSelection
    && selection.from === target.from
    && selection.to === target.to;
}

function dispatchSelection(editor: Editor, selection: Selection, next: SelectAllProgress['next']): boolean {
  const { state, view } = editor;
  if (!selectionMatchesRange(state.selection, selection)) {
    view.dispatch(state.tr.setSelection(selection));
  }
  const updatedState = editor.state;
  selectAllProgress.set(editor, {
    doc: updatedState.doc,
    selection: updatedState.selection,
    next,
  });
  return true;
}

function trackSelectAllProgress(editor: Editor): void {
  if (trackedSelectAllEditors.has(editor)) return;
  trackedSelectAllEditors.add(editor);

  const reset = () => selectAllProgress.delete(editor);
  const destroy = () => {
    reset();
    editor.off('selectionUpdate', reset);
    editor.off('update', reset);
    editor.off('destroy', destroy);
  };
  editor.on('selectionUpdate', reset);
  editor.on('update', reset);
  editor.on('destroy', destroy);
}

function createEditableDocumentSelection(doc: ProseMirrorNode): Selection {
  const firstNode = doc.firstChild;
  if (firstNode?.type.name !== Frontmatter.name) return new AllSelection(doc);
  return createSelectionAfterFrontmatter(doc, firstNode.nodeSize);
}

function selectionIncludesFrontmatter(selection: Selection, frontmatterEnd: number) {
  return (
    selection instanceof AllSelection
    || (!selection.empty && selection.from < frontmatterEnd && selection.to > 0)
  );
}

function createSelectionAfterFrontmatter(doc: ProseMirrorNode, frontmatterEnd: number) {
  const to = doc.content.size;
  const $from = doc.resolve(Math.min(frontmatterEnd, to));
  const $to = doc.resolve(to);
  return frontmatterEnd < to
    ? TextSelection.between($from, $to, 1)
    : TextSelection.near($to, -1);
}

export default Frontmatter;
