import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { FileAttachment } from './view-file';

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach(editor => editor.destroy()));
function editorFor(content: string) {
  const editor = new Editor({ extensions: [StarterKit, FileAttachment, Markdown], content, contentType: 'markdown' });
  editors.push(editor);
  return editor;
}

describe('legacy file attachment links', () => {
  it('renders legacy asset links as ordinary links and retains their physical path', async () => {
    const editor = editorFor('[报告.pdf](asset://localhost/%2Fbook%2Fattachments%2F%E6%8A%A5%E5%91%8A.pdf)');
    await vi.waitFor(() => expect(editor.getJSON().content?.[0].content?.[0]).toMatchObject({ type: 'text', text: '报告.pdf', marks: [{ type: 'link' }] }));
    expect(editor.view.dom.querySelector('a')?.getAttribute('href')).toBe('/book/attachments/%E6%8A%A5%E5%91%8A.pdf');
    expect(editor.view.dom.querySelector('.editor-file-attachment')).toBeNull();
    const reopened = editorFor(editor.getMarkdown());
    expect(reopened.getJSON().content?.[0].content?.[0]).toMatchObject({ type: 'text', text: '报告.pdf', marks: [{ type: 'link' }] });
  });
  it('normalizes a subsequently pasted legacy node into a normal link', async () => {
    const editor = editorFor('');
    editor.commands.insertContent({ type: 'fileAttachment', attrs: { name: 'LICENSE', url: './attachments/LICENSE' } });
    expect(editor.view.dom.querySelector('a')?.getAttribute('href')).toBe('./attachments/LICENSE');
    expect(editor.getMarkdown()).toContain('[LICENSE](./attachments/LICENSE)');
  });
});
