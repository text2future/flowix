import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Editor } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarkdownEditor } from './markdown-editor';
import { resetResidentEditorRuntimes } from './editor-resident-runtime';
import { ShortcutsProvider } from '@features/shortcuts';
import '@features/shortcuts/actions';

let container: HTMLDivElement;
let root: Root;

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  vi.stubGlobal('ResizeObserver', ResizeObserverStub);
  Object.defineProperties(Range.prototype, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: {
      configurable: true,
      value: () => ({ top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0 }),
    },
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  resetResidentEditorRuntimes();
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
});

interface MountOptions {
  content: string;
  notebookId: string;
  residentKey?: string;
  documentKey?: string;
}

/** 模拟「宿主列换了一篇文档」：整棵文档容器卸载，然后重新挂载。 */
async function remountRoot(): Promise<void> {
  await act(async () => root.unmount());
  root = createRoot(container);
}

async function mountDocument(
  options: MountOptions,
  created: Editor[],
  onChange?: (markdown: string) => void,
): Promise<Editor> {
  let editor: Editor | null = null;
  const getAttachmentContext = () => ({
    notebookId: options.notebookId,
    rootPath: `/notebooks/${options.notebookId}`,
    ownerPath: `/notebooks/${options.notebookId}/note.md`,
    documentPath: `/notebooks/${options.notebookId}/note.md`,
  });
  await act(async () => {
    root.render(
      <ShortcutsProvider overrides={{}}>
        <MarkdownEditor
          content={options.content}
          ownerPath={getAttachmentContext().ownerPath}
          getAttachmentContext={getAttachmentContext}
          residentKey={options.residentKey}
          documentKey={options.documentKey}
          onChange={onChange}
          onBeforeCreate={(instance) => { created.push(instance); editor = instance; }}
        />
      </ShortcutsProvider>,
    );
  });
  if (!editor) throw new Error('Editor did not mount');
  return editor;
}

/** 附件扩展把 notebookId 存在 storage 里，取它即可验证 getter 是否指向当前文档。 */
function attachmentNotebookId(editor: Editor): string | undefined {
  const storage = editor.storage.attachmentLink as { getNotebookId?: () => string | undefined } | undefined;
  return storage?.getNotebookId?.();
}

describe('resident markdown editor', () => {
  it('reuses one Editor across documents in the same host', async () => {
    const created: Editor[] = [];
    const first = await mountDocument(
      { content: '# First', notebookId: 'nb-a', residentKey: 'host-a', documentKey: 'doc-a' },
      created,
    );
    const firstContainer = first.view.dom.parentElement;
    expect(firstContainer?.className).toBe('editor-document-body');
    expect(first.getMarkdown()).toContain('First');

    await remountRoot();

    const second = await mountDocument(
      { content: '# Second', notebookId: 'nb-b', residentKey: 'host-a', documentKey: 'doc-b' },
      created,
    );

    expect(second).toBe(first);
    expect(created).toHaveLength(2);
    expect(created[0]).toBe(created[1]);
    expect(second.state.doc.textContent).toContain('Second');
    expect(second.state.doc.textContent).not.toContain('First');
    expect(second.view.dom.parentElement).toBe(firstContainer);
  });

  it('keeps extension context getters pointed at the document now attached', async () => {
    const created: Editor[] = [];
    const first = await mountDocument(
      { content: 'a', notebookId: 'nb-a', residentKey: 'host-a', documentKey: 'doc-a' },
      created,
    );
    expect(attachmentNotebookId(first)).toBe('nb-a');

    await remountRoot();

    const second = await mountDocument(
      { content: 'b', notebookId: 'nb-b', residentKey: 'host-a', documentKey: 'doc-b' },
      created,
    );
    expect(attachmentNotebookId(second)).toBe('nb-b');
  });

  it('keeps per-host instances apart', async () => {
    const created: Editor[] = [];
    const first = await mountDocument(
      { content: 'a', notebookId: 'nb-a', residentKey: 'host-a', documentKey: 'doc-a' },
      created,
    );
    await remountRoot();

    const second = await mountDocument(
      { content: 'b', notebookId: 'nb-b', residentKey: 'host-b', documentKey: 'doc-b' },
      created,
    );
    expect(second).not.toBe(first);
    expect(created[1]).not.toBe(created[0]);
  });

  it('still rebuilds per mount when no resident key is given', async () => {
    const created: Editor[] = [];
    await mountDocument({ content: 'a', notebookId: 'nb-a' }, created);
    await remountRoot();
    await mountDocument({ content: 'b', notebookId: 'nb-b' }, created);
    expect(created[1]).not.toBe(created[0]);
  });

  it('keeps local edits when the same document is re-attached', async () => {
    const created: Editor[] = [];
    let buffer = 'stable';
    const first = await mountDocument(
      { content: buffer, notebookId: 'nb-a', residentKey: 'host-a', documentKey: 'doc-a' },
      created,
      (markdown) => { buffer = markdown; },
    );
    // 本地编辑 → 卸载时落盘到缓冲区 → 重新挂载同一篇文档时不能冲回旧版本。
    act(() => first.commands.setContent('locally edited'));
    await remountRoot();

    await mountDocument(
      { content: buffer, notebookId: 'nb-a', residentKey: 'host-a', documentKey: 'doc-a' },
      created,
      (markdown) => { buffer = markdown; },
    );
    expect(created[1]).toBe(first);
    expect(created[1].state.doc.textContent).toContain('locally edited');
  });

  it('reloads when the file changed while the document was closed', async () => {
    const created: Editor[] = [];
    const first = await mountDocument(
      { content: 'stable', notebookId: 'nb-a', residentKey: 'host-a', documentKey: 'doc-a' },
      created,
    );
    expect(first.state.doc.textContent).toContain('stable');
    await remountRoot();

    // 同一个文档标识，但缓冲区已经是外部改动后的内容。
    await mountDocument(
      { content: 'changed on disk', notebookId: 'nb-a', residentKey: 'host-a', documentKey: 'doc-a' },
      created,
    );
    expect(created[1]).toBe(first);
    expect(created[1].state.doc.textContent).toContain('changed on disk');
  });
});
