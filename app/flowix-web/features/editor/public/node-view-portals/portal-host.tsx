import { Component, memo, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/core';
import {
  nodeViewPortalStoreFor,
  type NodeViewPortalEntry,
} from '@shared/lib/node-view-portal/store';

/**
 * 每个 NodeView 子树一层错误边界。
 *
 * 迁移前「一个块渲染失败只白一块」的隔离性来自「每块一个独立 React root」。
 * 收归到同一棵树之后，这份隔离不再自动存在，必须显式补回来，否则一个引用块
 * 抛错会带走编辑器里所有引用块。
 */
class PortalErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error('[node-view-portal] 引用块渲染失败', error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/**
 * 真正调用 NodeView 渲染函数的一层。
 *
 * 必须与 PortalErrorBoundary 分开：如果直接在 `PortalView` 的函数体里调用
 * `entry.render(...)`，异常会抛在边界**之外**（边界只是它的子元素），
 * 错误边界根本收不到。
 */
function PortalContent({ entry }: { entry: NodeViewPortalEntry }) {
  return <>{entry.render(entry.snapshot, entry.actions)}</>;
}

const PortalView = memo(function PortalView({ entry }: { entry: NodeViewPortalEntry }) {
  return <PortalErrorBoundary><PortalContent entry={entry} /></PortalErrorBoundary>;
}, (previous, next) => previous.entry.id === next.entry.id && previous.entry.snapshot === next.entry.snapshot);

/**
 * 编辑器内 NodeView 的渲染出口。
 *
 * 挂在编辑器自己的 React 树里（`markdown-editor.tsx` 的 `editorContentChildren`），
 * 因此不需要 `createRoot`：上下文直接继承，卸载由 React 负责。NodeView 那边只剩
 * 「注册 / 更新快照 / 注销」，`root.unmount()` 这条路径整体消失。
 */
export function EditorNodeViewPortalHost({ editor }: { editor: Editor }) {
  const store = useMemo(() => nodeViewPortalStoreFor(editor), [editor]);
  const entries = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  return (
    <>
      {entries.map((entry) => (
        // snapshot === undefined：NodeView 已注册但还没给出首份快照（构造期）。
        //
        // 这里**不能**再判断 `entry.target.isConnected`。portal 的目标被摘下
        // 文档只是暂时的（外壳换容器、tab 迁移、整块编辑器被搬动），此时跳过
        // 会让 React 把整棵子树卸载 —— 已加载的记录、面板开关、滚动位置全丢，
        // 挂回后还要等下一次 store 变化才重新加载。真正的泄漏由 store 的
        // sweep 负责回收（连续两次 flush 都脱离才删），条目一旦被删，这里自然
        // 就卸载了。往游离节点里 portal 是合法的，它随 target 一起回到文档。
        entry.snapshot !== undefined
          ? createPortal(<PortalView key={entry.id} entry={entry} />, entry.target, entry.id)
          : null
      ))}
    </>
  );
}
