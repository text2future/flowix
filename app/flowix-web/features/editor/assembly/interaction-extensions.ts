import type { Extensions } from '@tiptap/core';

import { SearchAndReplace } from '@features/editor/extensions/search-replace/search-replace';
import { SlashMenu } from '@features/editor/extensions/slash-menu/slash-menu';
import { TabCharacter } from '@features/editor/extensions/tab-character/tab-character';
import { MenuPinExtension } from '@features/editor/extensions/menu-pin/menu-pin';
import { BlockDragExtension } from '@features/editor/extensions/block-drag/block-drag';
import { ListTypeShortcuts } from '@features/editor/extensions/lists/list-transforms';
import type { ResolvedExtensionContext } from './extension-context';

/**
 * Input affordances layered on top of the schema: slash menu, tab/indent keys,
 * search, block drag and list shortcuts.
 *
 * Priorities here are higher than the chrome group, so a `Tab` inside the slash
 * menu is consumed by the menu before `TabCharacter` sees it.
 */
export function createInteractionExtensions({
  context,
}: ResolvedExtensionContext): Extensions {
  return [
    SlashMenu.configure({ onOpenComponentPicker: context.onOpenComponentPicker }),
    TabCharacter,
    SearchAndReplace,
    MenuPinExtension,
    BlockDragExtension,
    ListTypeShortcuts,
  ];
}
