import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorNodeViewPortalHost } from '@features/editor/public/node-view-portals/portal-host';
import { nodeViewPortalStoreFor } from '@shared/lib/node-view-portal/store';
import { WorkDocumentsReference } from './work-documents-reference-node';

// 这里只验证「真实 NodeView + 真实编辑器 + portal」这条链路，数据层全部替换成
// 可控的空结果：引用解析不出来时组件会渲染「正在定位资料列表…」，足以证明
// React 内容确实被渲染进了 ProseMirror 的 wrapper。
vi.mock('@features/memo/public/notebook-api', () => ({
  useNotebookById: () => ({ id: 'nb', path: '/notes' }),
}));
vi.mock('@features/collection/public/collection-reference-api', () => ({
  useCollectionReference: () => ({ item: null, fileIdentity: null, error: null }),
}));
vi.mock('@features/collection/public/title-api', () => ({
  useCollectionNameEdit: () => ({}),
  CollectionTitle: ({ title }: { title: string }) => <span>{title}</span>,
}));
vi.mock('@features/workspace/public/open-surface-api', () => ({
  openSurfaceAtPosition: vi.fn(async () => {}),
}));

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

describe('WorkDocumentsReference NodeView', () => {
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
      extensions: [StarterKit, WorkDocumentsReference],
      content: {
        type: 'doc',
        content: [{
          type: 'workDocumentsReference',
          attrs: { notebookId: 'nb', collectionId: 'col', relativePath: '资料.index.yaml' },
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

    const wrapper = mount.querySelector('.work-documents-reference-node');
    expect(wrapper).not.toBeNull();
    // 测试里没有附件上下文（editor.storage.attachmentLink 为空），组件会走
    // 「不属于当前笔记本」分支；关键是它确实把 React 内容渲染进了 wrapper。
    expect(wrapper?.querySelector('section')).not.toBeNull();
    expect(wrapper?.textContent).toContain('资料列表');
  });

  it('re-renders when the node attributes change', async () => {
    await renderHost();

    const { state, view } = editor;
    const tr = state.tr.setNodeMarkup(0, undefined, {
      notebookId: 'nb',
      collectionId: 'col-2',
      relativePath: '另一个.index.yaml',
    });
    await act(async () => view.dispatch(tr));
    await flush();

    expect(mount.querySelector('.work-documents-reference-node')?.textContent).toContain('另一个');
  });

  it('unregisters on destroy without leaving a React root behind', async () => {
    await renderHost();
    const store = nodeViewPortalStoreFor(editor);
    expect(store.size).toBe(1);

    await act(async () => editor.destroy());
    await flush();

    expect(store.size).toBe(0);
  });
});
