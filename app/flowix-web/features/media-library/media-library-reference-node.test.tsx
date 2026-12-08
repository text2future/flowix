import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EditorNodeViewPortalHost } from '@features/editor/public/node-view-portals/portal-host';
import { nodeViewPortalStoreFor } from '@shared/lib/node-view-portal/store';
import { MediaLibraryReference } from './media-library-reference-node';

// 只验证「真实 NodeView + 真实编辑器 + portal」这条链路。数据层全部换成可控的
// 空结果：编辑器没有 attachmentLink，组件走「不属于当前笔记本」分支，但标题、
// 命名、重挂语义都真实渲染，足以覆盖迁移后的三个契约。
vi.mock('@platform/tauri/client', () => ({
  files: { read: vi.fn(), getNotebookFolderOptions: vi.fn() },
  externalDocuments: { read: vi.fn(), write: vi.fn() },
  dialogs: { selectFiles: vi.fn() },
  collections: { resolve: vi.fn() },
  mediaResources: { get: vi.fn(), listPage: vi.fn() },
}));
vi.mock('@features/memo/store/note-store', () => ({
  useNoteStore: (select: (state: { notebooks: Array<{ id: string; path: string }> }) => unknown) =>
    select({ notebooks: [{ id: 'nb', path: '/notes' }] }),
}));
vi.mock('@features/collection/public/collection-reference-api', () => ({
  useCollectionReference: () => ({ item: null, fileIdentity: null, error: null, content: null }),
}));
vi.mock('@features/workspace/public/open-surface-api', () => ({
  openSurfaceAtPosition: vi.fn(async () => {}),
}));
vi.mock('@/lib/i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('./media-import', () => ({ importMediaLibraryFiles: vi.fn() }));
vi.mock('./rename-media-library', () => ({ renameMediaLibrary: vi.fn() }));

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

describe('MediaLibraryReference NodeView', () => {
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
      extensions: [StarterKit, MediaLibraryReference],
      content: {
        type: 'doc',
        content: [{
          type: 'mediaLibraryReference',
          attrs: { notebookId: 'nb', collectionId: 'col', relativePath: '图库.lib.yaml' },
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

  const section = () => mount.querySelector('.media-library-reference-node section');

  it('renders its React content into the ProseMirror wrapper', async () => {
    await renderHost();

    const wrapper = mount.querySelector('.media-library-reference-node');
    expect(wrapper).not.toBeNull();
    // 没有 attachmentLink，组件走「不属于当前笔记本」分支；关键是它确实把
    // React 内容渲染进了 wrapper，而不是留下一层空 div。
    expect(section()).not.toBeNull();
    expect(wrapper?.textContent).toContain('collection.notInCurrentNotebook');
    expect(wrapper?.textContent).toContain('图库');
  });

  it('re-renders when the node attributes change', async () => {
    await renderHost();

    const { state, view } = editor;
    const tr = state.tr.setNodeMarkup(0, undefined, {
      notebookId: 'nb',
      collectionId: 'col',
      relativePath: '相册.lib.yaml',
    });
    await act(async () => view.dispatch(tr));
    await flush();

    expect(mount.querySelector('.media-library-reference-node')?.textContent).toContain('相册');
  });

  /**
   * 迁移前这里靠组件上的 `key={notebookId:collectionId}` 强制重挂，用来清掉
   * 「上一个媒体库」的筛选面板开关、已加载记录和错误状态。收归 portal 之后
   * portal 的 key 必须是实例 id，重挂语义只能落到快照驱动的子元素上——这条
   * 用例把它钉成契约：换目标必须换掉整棵 DOM，只改路径不能。
   */
  it('remounts the surface when the referenced collection changes, but not for a path change', async () => {
    await renderHost();
    const first = section();
    expect(first).not.toBeNull();

    await act(async () => editor.view.dispatch(editor.state.tr.setNodeMarkup(0, undefined, {
      notebookId: 'nb',
      collectionId: 'col',
      relativePath: '相册.lib.yaml',
    })));
    await flush();
    expect(section()).toBe(first);

    await act(async () => editor.view.dispatch(editor.state.tr.setNodeMarkup(0, undefined, {
      notebookId: 'nb',
      collectionId: 'col-2',
      relativePath: '相册.lib.yaml',
    })));
    await flush();
    expect(section()).not.toBe(first);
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
