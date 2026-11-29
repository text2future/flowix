import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { ImageAttachment } from '@features/editor/extensions/attachment-link/nodes/view-image';
import { buildUploadContent, insertUploadContent } from './build-content';

describe('insertUploadContent', () => {
  it('inserts local files as Wiki references', () => {
    expect(buildUploadContent([{ kind: 'file', url: 'asset://x', name: '报告 #1.pdf',
      mimeType: 'application/pdf', size: 1, markdownHref: './attachments/%E6%8A%A5%E5%91%8A%20%231.pdf' }]))
      .toMatchObject([{ type: 'noteReference', attrs: { linkStyle: 'wiki', linkTarget: './attachments/报告 %231.pdf' } }]);
  });

  it('inserts extensionless files as Markdown links so they are not resolved as notes', () => {
    expect(buildUploadContent([{ kind: 'file', url: 'asset://x', name: 'LICENSE',
      mimeType: 'application/octet-stream', size: 1, markdownHref: './attachments/LICENSE' }]))
      .toMatchObject([{ type: 'text', text: 'LICENSE', marks: [{ type: 'link', attrs: { href: './attachments/LICENSE' } }] }]);
  });
  let editor: Editor | null = null;

  afterEach(() => {
    editor?.destroy();
    editor = null;
  });

  it('records an asynchronously completed image paste as one undoable history event', () => {
    editor = new Editor({
      extensions: [StarterKit, ImageAttachment],
      content: 'Before',
    });

    editor.commands.setTextSelection(editor.state.doc.content.size - 1);
    const before = editor.getJSON();
    insertUploadContent(editor.view, [{
      type: 'image',
      attrs: {
        src: 'https://example.com/pasted.png',
        alt: 'pasted.png',
        title: 'pasted.png',
        storageMode: null,
        storageKey: null,
      },
    }]);

    expect(editor.getJSON()).not.toEqual(before);
    expect(editor.commands.undo()).toBe(true);
    expect(editor.getJSON()).toEqual(before);
  });
});
