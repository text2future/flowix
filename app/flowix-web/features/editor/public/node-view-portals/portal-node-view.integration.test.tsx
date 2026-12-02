import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Editor, Node as TiptapNode } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EditorNodeViewPortalHost } from './portal-host';
import { nodeViewPortalStoreFor, type NodeViewPortalActions } from '@shared/lib/node-view-portal/store';
import { ReactPortalNodeView } from '@shared/lib/node-view-portal/react-portal-node-view';

/**
 * 把基类接进真实的 ProseMirror 编辑器，验证的是「PM 生命周期 + portal」这一段，
 * 而不是 store 自己的单元行为：
 * - 建 view 时 portal 能渲染进 wrapper；
 * - 事务更新走 update() → publish()，DOM 跟着变；
 * - editor.destroy() 后注册表清空、内容消失，且全程没有第二个 React root。
 *
 * 这个探针**不重写** update() / removeNode()：它们属于基类契约，这里正是它们
 * 在真实 PM 下的验收点。
 */
class ProbeNodeView extends ReactPortalNodeView<{ label: string }> {
  constructor(node: ProseMirrorNode, editor: Editor, view: EditorView, getPos: () => number | undefined) {
    super({ node, editor, view, getPos, className: 'portal-probe-node', dataType: 'portal-probe' });
    this.publish();
  }

  protected snapshot(): { label: string } {
    return { label: String(this.node.attrs.label ?? '') };
  }

  protected renderSurface(snapshot: { label: string }, _actions: NodeViewPortalActions) {
    return <span className="portal-probe-content">{snapshot.label}</span>;
  }

  protected replaceNode(_anchor: HTMLElement): void {}
}

const Probe = TiptapNode.create({
  name: 'portalProbe',
  group: 'block',
  atom: true,
  addAttributes() {
    return { label: { default: '' } };
  },
  parseHTML() {
    return [{ tag: 'div[data-portal-probe]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', { ...HTMLAttributes, 'data-portal-probe': 'true' }];
  },
  addNodeView() {
    return ({ node, editor, view, getPos }) => {
      const nodeView = new ProbeNodeView(node, editor, view, typeof getPos === 'function' ? getPos : () => undefined);
      instances.push(nodeView);
      return nodeView;
    };
  },
});

/** 直接对 NodeView 实例断言用（例如「拒收异类节点」无法从文档侧触发）。 */
const instances: ProbeNodeView[] = [];

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

const setLabel = (editor: Editor, label: string) => {
  const { state, view } = editor;
  const tr = state.tr;
  state.doc.forEach((node, offset) => {
    if (node.type.name === 'portalProbe') tr.setNodeMarkup(offset, undefined, { ...node.attrs, label });
  });
  view.dispatch(tr);
};

describe('NodeView portal integration with ProseMirror', () => {
  let mount: HTMLDivElement;
  let host: HTMLDivElement;
  let root: Root;
  let editor: Editor;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    instances.length = 0;
    mount = document.createElement('div');
    host = document.createElement('div');
    document.body.append(mount, host);
    root = createRoot(host);

    editor = new Editor({
      element: mount,
      extensions: [StarterKit, Probe],
      content: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'before' }] },
          { type: 'portalProbe', attrs: { label: 'first' } },
        ],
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

  it('renders into the wrapper ProseMirror owns', async () => {
    await renderHost();

    expect(mount.querySelector('.portal-probe-content')?.textContent).toBe('first');
    // 内容在 NodeView 的 wrapper 内部，而不是别处。
    expect(mount.querySelector('.portal-probe-node .portal-probe-content')).not.toBeNull();
  });

  it('updates through update() without recreating the wrapper', async () => {
    await renderHost();
    const wrapper = mount.querySelector('.portal-probe-node');

    await act(async () => setLabel(editor, 'second'));
    await flush();

    expect(mount.querySelector('.portal-probe-node')).toBe(wrapper);
    expect(mount.querySelector('.portal-probe-content')?.textContent).toBe('second');
  });

  it('deletes its own node through the shared remove action', async () => {
    await renderHost();
    const store = nodeViewPortalStoreFor(editor);
    const [entry] = store.getSnapshot();
    expect(entry).toBeDefined();

    await act(async () => entry!.actions.remove());
    await flush();

    expect(editor.state.doc.childCount).toBe(1);
    expect(editor.state.doc.textContent).toBe('before');
    expect(store.size).toBe(0);
    expect(mount.querySelector('.portal-probe-content')).toBeNull();
  });

  it('ignores write actions while the editor is read-only', async () => {
    await renderHost();
    const store = nodeViewPortalStoreFor(editor);
    editor.setEditable(false);

    await act(async () => store.getSnapshot()[0]!.actions.remove());
    await flush();

    // 只读期间整段守卫都不能让文档变动，否则会绕过编辑器的只读约束。
    expect(editor.state.doc.childCount).toBe(2);
    expect(store.size).toBe(1);
  });

  it('refuses an update carrying a node of another type', async () => {
    await renderHost();
    const view = instances[0]!;
    const paragraph = editor.schema.nodes.paragraph!.create();

    // ProseMirror 只在同位置换了节点时调用 update()；类型不同必须返回 false，
    // 让它重建 NodeView，而不是拿一个陌生节点的 attrs 继续渲染。
    expect(view.update(paragraph)).toBe(false);
    expect(mount.querySelector('.portal-probe-content')?.textContent).toBe('first');
  });

  it('converges to the new document on setContent without stale surfaces', async () => {
    await act(async () => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'portalProbe',
        attrs: { label: 'second' },
      });
    });
    await renderHost();
    const store = nodeViewPortalStoreFor(editor);
    expect(store.size).toBe(2);

    await act(async () => {
      editor.commands.setContent({
        type: 'doc',
        content: [
          { type: 'paragraph', content: [{ type: 'text', text: 'after' }] },
          { type: 'portalProbe', attrs: { label: 'replaced' } },
        ],
      });
    });
    await flush();

    const labels = Array.from(document.querySelectorAll('.portal-probe-content')).map((el) => el.textContent);
    expect(labels).toEqual(['replaced']);
    expect(store.size).toBe(1);
    expect(store.getSnapshot().map((entry) => entry.id)).toHaveLength(1);
  });

  it('clears the registry when the editor is destroyed', async () => {
    await renderHost();
    const store = nodeViewPortalStoreFor(editor);
    expect(store.size).toBe(1);

    await act(async () => editor.destroy());
    await flush();

    expect(store.size).toBe(0);
    expect(document.querySelector('.portal-probe-content')).toBeNull();
  });

  it('keeps rendering other blocks when one is deleted', async () => {
    await act(async () => {
      editor.commands.insertContentAt(editor.state.doc.content.size, {
        type: 'portalProbe',
        attrs: { label: 'third' },
      });
    });
    await renderHost();
    expect(document.querySelectorAll('.portal-probe-content')).toHaveLength(2);

    const { state, view } = editor;
    const tr = state.tr;
    state.doc.forEach((node, offset) => {
      if (node.type.name === 'portalProbe' && node.attrs.label === 'first') tr.delete(offset, offset + node.nodeSize);
    });
    await act(async () => view.dispatch(tr));
    await flush();

    const labels = Array.from(document.querySelectorAll('.portal-probe-content')).map((el) => el.textContent);
    expect(labels).toEqual(['third']);
  });

  it('exposes stable actions to the surface', async () => {
    const seen: NodeViewPortalActions[] = [];
    class ActionsProbeView extends ProbeNodeView {
      protected renderSurface(snapshot: { label: string }, actions: NodeViewPortalActions) {
        seen.push(actions);
        return <span className="portal-probe-content">{snapshot.label}</span>;
      }
    }
    const ActionsProbe = Probe.extend({
      addNodeView() {
        return ({ node, editor: viewEditor, view, getPos }) =>
          new ActionsProbeView(node, viewEditor, view, typeof getPos === 'function' ? getPos : () => undefined);
      },
    });
    editor.destroy();
    editor = new Editor({
      element: mount,
      extensions: [StarterKit, ActionsProbe],
      content: { type: 'doc', content: [{ type: 'portalProbe', attrs: { label: 'a' } }] },
    });
    await renderHost();
    await act(async () => setLabel(editor, 'b'));
    await flush();

    expect(seen.length).toBeGreaterThan(1);
    expect(new Set(seen).size).toBe(1);
  });
});
