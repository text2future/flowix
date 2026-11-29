import { describe, expect, it } from 'vitest';
import { Editor as PackageEditor, Mark } from '@tiptap/core';
import { Bold } from '@tiptap/extension-bold';
import { StarterKit } from '@tiptap/starter-kit';
import { ListItem } from '@tiptap/extension-list/item';
import { ListItem as LocalListItem } from './extensions/tiptap/extension-list/src/item/index';
import { StarterKit as LocalStarterKit } from './extensions/tiptap/starter-kit/src/index';
import { Markdown as PackageMarkdown } from '@tiptap/markdown';
import { Node as PackageNode } from '@tiptap/pm/model';
import { EditorState as PackageState } from '@tiptap/pm/state';
import { EditorView as PackageView } from '@tiptap/pm/view';
import { Node as ProseMirrorNode } from 'prosemirror-model';
import { EditorState as ProseMirrorState } from 'prosemirror-state';
import { EditorView as ProseMirrorView } from 'prosemirror-view';
import { EditorState as LocalState } from './pm/state/index';
import { Editor as LocalEditor } from './core/index';
import { Markdown as LocalMarkdown } from './extensions/markdown/index';

describe('local editor engine resolution', () => {
  it('shares the local core with application and upstream extensions', () => {
    expect(PackageEditor).toBe(LocalEditor);
    expect(Bold).toBeInstanceOf(Mark);
    expect(PackageMarkdown).toBe(LocalMarkdown);
    expect(StarterKit).toBe(LocalStarterKit);
    expect(ListItem).toBe(LocalListItem);
  });

  it('shares ProseMirror instances through the local pm wrapper', () => {
    expect(PackageNode).toBe(ProseMirrorNode);
    expect(PackageState).toBe(ProseMirrorState);
    expect(PackageState).toBe(LocalState);
    expect(PackageView).toBe(ProseMirrorView);
  });
});
