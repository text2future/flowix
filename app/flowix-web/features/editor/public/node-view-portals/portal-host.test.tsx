import { act, StrictMode, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { EditorNodeViewPortalHost } from './portal-host';
import { nodeViewPortalStoreFor, type NodeViewPortalActions } from '@shared/lib/node-view-portal/store';
import { ReactPortalNodeView } from '@shared/lib/node-view-portal/react-portal-node-view';

/** 渲染次数用外部计数器观察，避免依赖 React DevTools。 */
let renders = 0;

/**
 * 这些用例只关心「注册 → 渲染 → 注销」，不碰文档，所以编辑器侧给最小桩：
 * 定位永远失败（nodeAt 返回 null），删除/改 attrs 自然变成空操作。
 */
const stubNode = { type: { name: 'fakeSurface' }, attrs: {} } as unknown as ProseMirrorNode;
const stubView = {
  dom: document.createElement('div'),
  isDestroyed: false,
  state: { doc: { nodeAt: () => null } },
  dispatch: () => {},
} as unknown as EditorView;

function hostOptions(owner: object, className: string, dataType: string) {
  return { node: stubNode, editor: owner as Editor, view: stubView, getPos: () => 0, className, dataType };
}

class FakeNodeView extends ReactPortalNodeView<{ label: string }> {
  private label: string;

  constructor(owner: object, label: string) {
    super(hostOptions(owner, 'fake-portal-node', 'fake-portal'));
    this.label = label;
    this.publish();
  }

  setLabel(label: string): void {
    this.label = label;
    this.publish();
  }

  protected snapshot(): { label: string } {
    return { label: this.label };
  }

  protected renderSurface(snapshot: { label: string }): ReactNode {
    renders += 1;
    return <span className="fake-portal">{snapshot.label}</span>;
  }

  protected replaceNode(_anchor: HTMLElement): void {}
}

/** 构造期不发布快照：宿主必须跳过，而不是拿空快照去渲染。 */
class PendingNodeView extends ReactPortalNodeView<{ label: string }> {
  private label: string;

  constructor(owner: object, label: string) {
    super(hostOptions(owner, 'pending-portal-node', 'pending-portal'));
    this.label = label;
  }

  flushSnapshot(): void {
    this.publish();
  }

  protected snapshot(): { label: string } {
    return { label: this.label };
  }

  protected renderSurface(snapshot: { label: string }): ReactNode {
    return <span className="fake-portal">{snapshot.label}</span>;
  }

  protected replaceNode(_anchor: HTMLElement): void {}
}

class ThrowingNodeView extends FakeNodeView {
  protected renderSurface(): ReactNode {
    throw new Error('surface failed');
  }
}

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
  });
};

describe('NodeView portal surfaces', () => {
  let host: HTMLDivElement;
  let root: Root;
  let owner: object;

  beforeEach(() => {
    renders = 0;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    owner = {};
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    document.body.innerHTML = '';
  });

  const mountHost = async () => {
    await act(async () => {
      root.render(<EditorNodeViewPortalHost editor={owner as unknown as Editor} />);
    });
  };

  /** NodeView 的 wrapper 由 ProseMirror 插入文档；这里模拟同样的挂载顺序。 */
  const createNode = (label: string) => {
    const view = new FakeNodeView(owner, label);
    document.body.append(view.dom);
    return view;
  };

  it('renders a registered surface into the node view wrapper', async () => {
    const view = createNode('first');
    await mountHost();

    expect(view.dom.querySelector('.fake-portal')?.textContent).toBe('first');
  });

  it('skips the surface until the first snapshot is published', async () => {
    const view = new PendingNodeView(owner, 'pending');
    document.body.append(view.dom);
    await mountHost();

    expect(view.dom.querySelector('.fake-portal')).toBeNull();

    await act(async () => view.flushSnapshot());
    await flush();

    expect(view.dom.querySelector('.fake-portal')?.textContent).toBe('pending');
  });

  it('does not re-render when the published snapshot is shallow-equal', async () => {
    const view = createNode('stable');
    await mountHost();
    const initialRenders = renders;

    view.setLabel('stable');
    await flush();

    expect(renders).toBe(initialRenders);
  });

  it('re-renders only the changed surface', async () => {
    const first = createNode('a');
    const second = createNode('b');
    await mountHost();
    const initialRenders = renders;

    first.setLabel('a2');
    await flush();

    expect(first.dom.querySelector('.fake-portal')?.textContent).toBe('a2');
    expect(second.dom.querySelector('.fake-portal')?.textContent).toBe('b');
    expect(renders).toBe(initialRenders + 1);
  });

  it('removes the surface and the registry entry on destroy', async () => {
    const view = createNode('gone');
    await mountHost();

    await act(async () => view.destroy());
    await flush();

    expect(view.dom.querySelector('.fake-portal')).toBeNull();
    expect(nodeViewPortalStoreFor(owner).size).toBe(0);
  });

  it('isolates a throwing surface from the others', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = new ThrowingNodeView(owner, 'broken');
    document.body.append(broken.dom);
    const healthy = createNode('healthy');
    await mountHost();

    expect(broken.dom.querySelector('.fake-portal')).toBeNull();
    expect(healthy.dom.querySelector('.fake-portal')?.textContent).toBe('healthy');
    spy.mockRestore();
  });

  it('keeps the same wrapper when the node moves without being recreated', async () => {
    const view = createNode('moved');
    await mountHost();
    const wrapper = view.dom;

    // ProseMirror 移动 node view 时只改父节点，wrapper 与 portal 目标都不变。
    const otherParent = document.createElement('section');
    document.body.append(otherParent);
    otherParent.append(wrapper);
    await flush();

    expect(view.dom).toBe(wrapper);
    expect(view.dom.querySelector('.fake-portal')?.textContent).toBe('moved');
    expect(nodeViewPortalStoreFor(owner).size).toBe(1);
  });

  it('re-renders only the changed surface among 20 blocks', async () => {
    // §6 T4 的实际规模：memo 失效时这里是 20 次渲染，而不是 1 次。
    const views = Array.from({ length: 20 }, (_, index) => createNode(`block-${index}`));
    await mountHost();
    const initialRenders = renders;

    views[7].setLabel('block-7-changed');
    await flush();

    expect(views[7].dom.querySelector('.fake-portal')?.textContent).toBe('block-7-changed');
    expect(views[19].dom.querySelector('.fake-portal')?.textContent).toBe('block-19');
    expect(renders).toBe(initialRenders + 1);
  });

  it('survives a StrictMode double mount without registering twice', async () => {
    const view = createNode('strict');
    await act(async () => {
      root.render(
        <StrictMode>
          <EditorNodeViewPortalHost editor={owner as unknown as Editor} />
        </StrictMode>,
      );
    });
    await flush();

    expect(view.dom.querySelector('.fake-portal')?.textContent).toBe('strict');
    expect(nodeViewPortalStoreFor(owner).size).toBe(1);
  });

  it('keeps the surface when the wrapper is only transiently detached', async () => {
    const view = createNode('detached-once');
    await mountHost();
    await flush();
    const store = nodeViewPortalStoreFor(owner);
    const parent = view.dom.parentElement;

    // 整块编辑器被临时摘下文档：一次 flush 里 target 游离，不代表泄漏。
    view.dom.remove();
    await act(async () => {
      new FakeNodeView(owner, 'trigger-a');
    });
    await flush();
    expect(store.getSnapshot().some((entry) => entry.target === view.dom)).toBe(true);

    parent?.append(view.dom);
    await act(async () => {
      new FakeNodeView(owner, 'trigger-b');
    });
    await flush();

    expect(store.getSnapshot().some((entry) => entry.target === view.dom)).toBe(true);
    expect(view.dom.querySelector('.fake-portal')?.textContent).toBe('detached-once');
  });

  it('keeps the rendered content across a transient detach, not just the registry entry', async () => {
    const view = createNode('survives');
    await mountHost();
    await flush();
    const parent = view.dom.parentElement;

    // 整块编辑器被搬动（外壳换容器、tab 迁移）时 wrapper 会短暂游离，而
    // 这期间通常是别的块在 publish —— 宿主照样会重渲染。如果这里因为
    // 「没连上文档」就跳过，React 会把这块子树整个卸载：已加载的记录、
    // 面板开关、滚动位置全丢，回到文档后要等下一次 store 变化才重新加载。
    view.dom.remove();
    await act(async () => {
      new FakeNodeView(owner, 'unrelated');
    });
    await flush();

    parent?.append(view.dom);
    await flush();

    expect(view.dom.querySelector('.fake-portal')?.textContent).toBe('survives');
  });

  it('drops entries whose wrapper stays detached across two flushes without unpublish', async () => {
    const view = createNode('leaked');
    await mountHost();
    await flush();
    const store = nodeViewPortalStoreFor(owner);

    // 模拟 NodeView 忘记注销：wrapper 被摘掉且不再挂回。
    view.dom.remove();
    await act(async () => {
      new FakeNodeView(owner, 'trigger-a');
    });
    await flush();
    await act(async () => {
      new FakeNodeView(owner, 'trigger-b');
    });
    await flush();

    expect(store.getSnapshot().some((entry) => entry.target === view.dom)).toBe(false);
    expect(view.dom.querySelector('.fake-portal')).toBeNull();
  });

  it('re-registers a swept entry on the next publish instead of staying blank forever', async () => {
    const view = createNode('swept');
    await mountHost();
    await flush();
    const store = nodeViewPortalStoreFor(owner);

    view.dom.remove();
    await act(async () => { new FakeNodeView(owner, 'trigger-a'); });
    await flush();
    await act(async () => { new FakeNodeView(owner, 'trigger-b'); });
    await flush();
    expect(store.getSnapshot().some((entry) => entry.target === view.dom)).toBe(false);

    // NodeView 还活着（这里只是被误判成泄漏），下一次 update 必须把它捞回来，
    // 否则块永久空白 —— sweep 的误删代价不对称，这是唯一的自愈路径。
    document.body.append(view.dom);
    await act(async () => { view.setLabel('recovered'); });
    await flush();

    expect(store.getSnapshot().some((entry) => entry.target === view.dom)).toBe(true);
    expect(view.dom.querySelector('.fake-portal')?.textContent).toBe('recovered');
  });
});

describe('node-specific actions', () => {
  it('merges extra callbacks into the same stable action object', async () => {
    const owner = {};
    const picked: string[] = [];
    type ExtraActions = NodeViewPortalActions & { pick(anchor: HTMLElement): void };
    const seen: ExtraActions[] = [];

    class ExtraActionsView extends ReactPortalNodeView<{ step: number }, ExtraActions> {
      private step = 0;
      constructor() {
        super(hostOptions(owner, 'extra-actions', 'extra-actions'));
        this.publish();
      }
      bump() {
        this.step += 1;
        this.publish();
      }
      protected createActions(base: NodeViewPortalActions): ExtraActions {
        return { ...base, pick: (anchor) => { picked.push(anchor.tagName); } };
      }
      protected snapshot() {
        return { step: this.step };
      }
      protected renderSurface(_snapshot: { step: number }, actions: ExtraActions) {
        seen.push(actions);
        return null;
      }
      protected replaceNode(_anchor: HTMLElement) {}
    }

    const view = new ExtraActionsView();
    document.body.append(view.dom);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await act(async () => {
      root.render(<EditorNodeViewPortalHost editor={owner as unknown as Editor} />);
    });
    view.bump();
    await flush();

    expect(new Set(seen).size).toBe(1);
    expect(Object.isFrozen(seen[0])).toBe(true);
    seen[0].pick(document.createElement('button'));
    expect(picked).toEqual(['BUTTON']);

    await act(async () => root.unmount());
    document.body.innerHTML = '';
  });
});

describe('destroy contract', () => {
  it('unregisters even when subclass cleanup throws', async () => {
    const owner = {};
    class ThrowingCleanupView extends FakeNodeView {
      protected override onDestroy(): void {
        throw new Error('cleanup failed');
      }
    }

    const view = new ThrowingCleanupView(owner, 'throwing');
    document.body.append(view.dom);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await act(async () => {
      root.render(<EditorNodeViewPortalHost editor={owner as unknown as Editor} />);
    });

    expect(() => view.destroy()).toThrow('cleanup failed');
    await flush();

    expect(nodeViewPortalStoreFor(owner).size).toBe(0);
    expect(view.dom.querySelector('.fake-portal')).toBeNull();

    await act(async () => root.unmount());
    document.body.innerHTML = '';
  });
});

describe('NodeViewPortalActions stability', () => {
  it('hands the surface a stable actions object across updates', async () => {
    const owner = {};
    const seen: NodeViewPortalActions[] = [];

    class ActionProbeView extends ReactPortalNodeView<{ step: number }> {
      private step = 0;
      constructor() {
        super(hostOptions(owner, 'action-probe', 'action-probe'));
        this.publish();
      }
      bump() {
        this.step += 1;
        this.publish();
      }
      protected snapshot() {
        return { step: this.step };
      }
      protected renderSurface(_snapshot: { step: number }, actions: NodeViewPortalActions) {
        seen.push(actions);
        return null;
      }
      protected replaceNode(_anchor: HTMLElement) {}
    }

    const view = new ActionProbeView();
    document.body.append(view.dom);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    await act(async () => {
      root.render(<EditorNodeViewPortalHost editor={owner as unknown as Editor} />);
    });

    view.bump();
    await flush();

    expect(seen.length).toBeGreaterThan(1);
    expect(new Set(seen).size).toBe(1);

    await act(async () => root.unmount());
    document.body.innerHTML = '';
  });
});
