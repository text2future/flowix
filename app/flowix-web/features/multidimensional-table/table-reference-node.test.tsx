import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorNodeViewPortalHost } from '@features/editor/public/node-view-portals/portal-host';
import { nodeViewPortalStoreFor } from '@shared/lib/node-view-portal/store';
import { TableReference } from './table-reference-node';

// 只验证「真实 NodeView + 真实编辑器 + portal」这条链路：数据层全部换成可控的
// 空结果，引用定位不出来时渲染「正在定位多维表格…」，足以证明 React 内容确实
// 被渲染进了 ProseMirror 的 wrapper。真实的 TableDocumentView 是 lazy 的，这里
// 走不到它，也就不会把整张表格拖进测试。
vi.mock('@features/memo/store/note-store', () => ({
  useNoteStore: (selector: (state: { notebooks: Array<{ id: string; path: string }> }) => unknown) =>
    selector({ notebooks: [{ id: 'nb', path: '/notes' }] }),
}));
vi.mock('@features/collection/public/collection-reference-api', () => ({
  useCollectionReference: () => ({ item: null, fileIdentity: null, error: null }),
}));
vi.mock('@features/workspace/public/open-surface-api', () => ({
  openSurfaceAtPosition: vi.fn(async () => {}),
}));

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

describe('TableReference NodeView', () => {
  let mount: HTMLDivElement;
  let host: HTMLDivElement;
  let root: Root;
  let editor: Editor;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    mount = document.createElement('div');
    host = document.createElement('div');
    document.body.append(mount, host);
    root = createRoot(host);
    editor = new Editor({
      element: mount,
      extensions: [StarterKit, TableReference],
      content: {
        type: 'doc',
        content: [{
          type: 'tableReference',
          attrs: { notebookId: 'nb', collectionId: 'col', relativePath: '数据.table.yaml', viewId: null },
        }],
      },
    });
  });

  afterEach(async () => {
    editor.destroy();
    await act(async () => root.unmount());
    document.body.innerHTML = '';
  });

  const renderHost = async () => {
    await act(async () => {
      root.render(<EditorNodeViewPortalHost editor={editor} />);
    });
    await flush();
  };

  it('renders its React content into the ProseMirror wrapper', async () => {
    await renderHost();

    const wrapper = mount.querySelector('.table-reference-node');
    expect(wrapper).not.toBeNull();
    // 测试里没有附件上下文（editor.storage.attachmentLink 为空），组件走
    // 「不属于当前笔记本」分支；关键是 React 内容确实进了 wrapper。
    expect(wrapper?.querySelector('.table-reference-node__surface')).not.toBeNull();
    expect(wrapper?.textContent).toContain('数据');
  });

  it('re-renders when the node attributes change', async () => {
    await renderHost();

    const { state, view } = editor;
    const tr = state.tr.setNodeMarkup(0, undefined, {
      notebookId: 'nb',
      collectionId: 'col',
      relativePath: '另一个.table.yaml',
      viewId: null,
    });
    await act(async () => view.dispatch(tr));
    await flush();

    expect(mount.querySelector('.table-reference-node')?.textContent).toContain('另一个');
  });

  it('unregisters on destroy without leaving a React root behind', async () => {
    await renderHost();
    const store = nodeViewPortalStoreFor(editor);
    expect(store.size).toBe(1);

    await act(async () => editor.destroy());
    await flush();

    expect(store.size).toBe(0);
    expect(document.querySelector('.table-reference-node__surface')).toBeNull();
  });
});
