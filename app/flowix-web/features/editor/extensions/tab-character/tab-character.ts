import { Extension } from '@tiptap/core';
import { Plugin, TextSelection } from '@tiptap/pm/state';

import { indentAcrossListTypes, outdentAcrossListTypes } from '../lists/list-transforms';

const TABLE_CELL_TYPES = new Set(['tableCell', 'tableHeader']);
const LIST_ITEM_TYPES = new Set(['listItem', 'taskItem']);
function isInsideTableCell(selection: TextSelection): boolean {
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    if (TABLE_CELL_TYPES.has($from.node(depth).type.name)) {
      return true;
    }
  }
  return false;
}

function getListItemType(selection: TextSelection): 'listItem' | 'taskItem' | null {
  const { $from } = selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const typeName = $from.node(depth).type.name;
    if (TABLE_CELL_TYPES.has(typeName)) return null;
    if (LIST_ITEM_TYPES.has(typeName)) {
      return typeName as 'listItem' | 'taskItem';
    }
  }
  return null;
}

export const TabCharacter = Extension.create({
  name: 'tabCharacter',
  priority: 1000,

  addProseMirrorPlugins() {
    const editor = this.editor;

    return [
      new Plugin({
        props: {
          handleKeyDown(view, event) {
            if (event.key !== 'Tab') return false;
            if (event.altKey || event.ctrlKey || event.metaKey) return false;
            if (event.isComposing || !editor.isEditable) return false;

            const { selection } = view.state;
            if (!(selection instanceof TextSelection)) return false;

            const listItemType = getListItemType(selection);
            if (listItemType) {
              event.preventDefault();
              if (event.shiftKey) {
                if (!outdentAcrossListTypes(editor)) editor.commands.liftListItem(listItemType);
              } else {
                if (!indentAcrossListTypes(editor)) editor.commands.sinkListItem(listItemType);
              }
              return true;
            }

            // Lists own Tab even inside a cell, including when an item cannot
            // indent further. Only ordinary cell content falls through to table navigation.
            if (isInsideTableCell(selection)) {
              return false;
            }
            if (event.shiftKey) return false;

            event.preventDefault();
            editor.chain().focus().insertContent('\t').run();
            return true;
          },
        },
      }),
    ];
  },
});
