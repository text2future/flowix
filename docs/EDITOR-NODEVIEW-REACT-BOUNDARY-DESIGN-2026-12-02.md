# 编辑器 NodeView 的 React 边界：完整设计方案

> 日期：2026-12-02
> 范围：`app/flowix-web/features/{multidimensional-table,work-documents,media-library}/*-reference-node.tsx` 三个 NodeView
> 前置数据：`.build/perf-scroll/run-react-roots.mjs`（独立 root vs 中心 root + portal 的实测）
> 相关文档：`EDITOR-SCROLL-PERF-PLAN-2026-12-01.md`（滚动路径）、`EDITOR-ARCH-PERF-REVIEW-2026-12-01.md`（打开/打字/保存路径）

---

## 0. 先说清楚"完整地做"到底改的是什么

现状的问题不是"用了 createRoot"，而是**这 3 个 React 子树没有任何一方拥有它的销毁时机**：

```
React 组件（markdown-editor.tsx:356 附近的 effect）
  → editor.chain().setContent(...)
  → ProseMirror EditorView.updateState()
  → NodeView.destroy()                        ← 同步，且此刻可能仍在 React 提交周期内
  → root.unmount()                            ← 对另一个 root 做同步卸载 ⇒ React 报错
```

三个模块各自用同一行 `window.setTimeout(() => root.unmount(), 0)` 绕开，是症状一致的证据。

**所以"完整地做"= 把销毁时机收归 React，而不是把 `unmount` 挪得更晚。**

目标形态只有一句话：

> 这 3 类 NodeView 不再自己持有 React root。它们在编辑器的主 React 树里注册"我这里要渲染一个 React 子树"，由一个**常驻宿主组件**通过 `createPortal` 渲染进去。NodeView 的 `destroy()` 只做一件事：从注册表里删掉自己。

这样 `root.unmount()` 在这条链上**根本不存在**，竞态是被消除的，不是被推迟的。

### 一个必须提前说清的取舍

迁移后：**1 个 root + N 个 portal**，而不是 N 个 root。

实测（20 块 × 20 行表格，`flushSync` 强制同步提交，5 轮中位）：

| 方案 | 装载 20 块 | 单块更新 | 全量更新 | 全部卸载 |
|---|---|---|---|---|
| 独立 root（现状） | 5.10ms | 0.20ms | 3.80ms | 0.70ms |
| 1 root + portal（朴素） | 5.40ms | **3.70ms** | 3.80ms | 0.60ms |
| 1 root + portal + memo | 4.70ms | 0.30ms | 4.10ms | 0.50ms |

**朴素 portal 会让"改一个块"慢 18 倍**（0.20 → 3.70ms）——因为改一个块要重渲染整棵 portal 列表，而这正好是编辑表格引用时的热路径。

结论：**memo 与"快照身份稳定"不是优化项，是这套方案能不能成立的前提。** 下面第 3 节整节都在讲这件事。

---

## 1. 目标与不变量

落地后必须同时成立：

| # | 不变量 | 怎么验 |
|---|---|---|
| I1 | 编辑器内不再出现 `createRoot(`，也不出现 `root.unmount()` | `rg "createRoot\(" features/editor features/*/*-reference-node.tsx` 无命中 |
| I2 | 任意时刻，编辑器内 React root 数量恒为 1（宿主组件本身，不额外建 root） | 宿主是普通组件，root 归外层 React 树所有 |
| I3 | 单个引用块的 attrs 变化，不导致其它块重渲染 | 探针：20 块中改 1 块，渲染计数 = 1，耗时不劣于 0.3ms |
| I4 | 一个块渲染抛错，不影响其它块 | 每块包 ErrorBoundary，注入抛错块验证其余仍可见 |
| I5 | 编辑器销毁后，注册表为空、无游离 portal | `registry.size === 0`，且 wrapper 内不再有任何渲染内容（portal 目标就是 wrapper 本身，没有独立容器元素） |
| I6 | 内容在**同一帧**内可见（不产生闪烁） | 注册后 `queueMicrotask` 刷新，早于下一次 paint |

不在目标内：

- 不重做 `table-reference-node` 的 breakout / 表头吸顶逻辑（`collectLayoutSync` / `applyLayoutSync` / IntersectionObserver 全部原样保留）。
- 不动另外 12 处 `createRoot`（对话框、右键菜单、属性面板、slash menu 等）。它们是**刻意的**独立 root，生命周期由调用点显式管理，没有 PM 参与，没有这个问题。**迁移范围就是 3 个文件，不要扩大。**
- 不引入状态管理库、不引入 react-dom 之外的新依赖。

---

## 2. 目标架构

```
markdown-editor (React)
└─ OverlayScrollbar .editor-content
   ├─ <div ref={editorMountRef}>            ← PM 的 DOM 由 command 挂到这里
   │   └─ .editor-document-body
   │       ├─ p / h2 / ...
   │       ├─ div.table-reference-node      ← NodeView 的 wrapper，只作 portal 目标
   │       │   └─ (portal 内容从这里渲染进来)
   │       └─ div.media-library-reference-node
   └─ <EditorNodeViewPortalHost editor={editorInstance} />   ← 新增，宿主
```

宿主是**普通 React 组件**，位于编辑器自己的 React 子树里（`markdown-editor.tsx` 的 `editorContentChildren` 里，`<div ref={editorMountRef} />` 的兄弟节点）。因为它在树里，所以：

- 不需要 `createRoot`；
- 自动继承上层所有 Provider/Context——这正是现在每个块各自包一层 `I18nProvider` 的原因，迁移后**一层都不用包**；
- 卸载由 React 自己负责，`unmount` 这个动作从代码里消失。

### 新增/修改文件

| 文件 | 作用 | 规模 |
|---|---|---|
| `shared/lib/node-view-portal/store.ts` | 注册表 + 微任务合并 + `useSyncExternalStore` 契约 | 143 行 |
| `shared/lib/node-view-portal/react-portal-node-view.ts` | 三个 NodeView 的公共基类（含共用的写入管线） | 232 行 |
| `features/editor/public/node-view-portals/portal-host.tsx` | 宿主组件 + 每块 ErrorBoundary | 75 行 |
| `features/editor/markdown-editor.tsx` | 挂一行宿主 | +2 行 |
| 三个 `*-reference-node.tsx` | 删 root、改成 publish 快照；再收走重复的写入管线 | 214→189 / 548→510 / 729→694 |

**为什么 store 与基类在 `shared/`，宿主却在 `editor/`**：`editor` 本来就依赖 `work-documents`（扩展装配），基类若放 `features/editor/public/` 会立刻形成 `editor ↔ work-documents` 双向依赖，架构门禁直接变红——这一点在 P1 落地时被 `check-architecture.mjs` 实测确认过。store 与基类不依赖任何 feature（owner 只要求是个对象），放 `shared/lib` 既符合分层，也不产生 feature 边；宿主需要 `Editor` 类型、且语义上就是「编辑器内的渲染出口」，留在 editor。

---

## 3. 四个关键机制

### 3.1 注册表：只存"渲染所需的不可变快照"，不存 NodeView

```ts
// shared/lib/node-view-portal/store.ts
import type { ReactNode } from 'react';

/** NodeView 暴露给 React 侧的全部能力。生命周期与 NodeView 实例一致，引用必须稳定。 */
export interface NodeViewPortalActions {
  remove(): void;
  replace(anchor: HTMLElement): void;
  // 各 NodeView 自有的回调（切换视图、改相对路径）由子类 createActions() 扩展成
  // 派生接口，不在这里开一个 `extra?: Record<...>` —— 那样 call site 全是字符串键。
}

export interface NodeViewPortalEntry {
  readonly id: string;
  /** portal 目标：NodeView 自己的 wrapper。 */
  readonly target: HTMLElement;
  /**
   * 只在"渲染真的需要变"时才换新对象——这是 memo 生效的唯一依据。
   * `undefined` 表示「构造期，还没给出首份快照」，宿主必须跳过。
   */
  readonly snapshot: unknown;
  readonly render: (snapshot: unknown, actions: NodeViewPortalActions) => ReactNode;
  readonly actions: NodeViewPortalActions;
}

/** 内部记录：条目本身 + sweep 需要的两个观察字段。 */
interface EntryRecord {
  entry: NodeViewPortalEntry;
  wasConnected: boolean;
  detachedFlushes: number;
}

export class NodeViewPortalStore {
  private records = new Map<string, EntryRecord>();
  private listeners = new Set<() => void>();
  private snapshot: readonly NodeViewPortalEntry[] = [];
  private flushScheduled = false;

  register(entry: NodeViewPortalEntry): void {
    this.records.set(entry.id, { entry, wasConnected: entry.target.isConnected, detachedFlushes: 0 });
    this.schedule();
  }

  /** 快照没变就什么都不做——这条守卫挡掉了绝大多数无意义的重渲染。 */
  publish(id: string, snapshot: unknown): void {
    const record = this.records.get(id);
    if (!record || Object.is(record.entry.snapshot, snapshot)) return;
    this.records.set(id, { ...record, entry: { ...record.entry, snapshot } });
    this.schedule();
  }

  /** 被 sweep 误删过的 NodeView 靠这个判断要不要重新注册（自愈）。 */
  isRegistered(id: string): boolean { return this.records.has(id); }

  unpublish(id: string): void {
    if (!this.records.delete(id)) return;
    this.schedule();
  }

  getSnapshot = (): readonly NodeViewPortalEntry[] => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /**
   * 兜底回收：NodeView 忘记 unpublish 时，目标连续两次 flush 都脱离文档才回收。
   * 只回收「曾经连接过」的条目——构造到插入之间 target 本来就是游离的。
   */
  private sweep(): void {
    for (const [id, record] of this.records) {
      if (record.entry.target.isConnected) {
        record.wasConnected = true;
        record.detachedFlushes = 0;
        continue;
      }
      if (!record.wasConnected) continue;
      if ((record.detachedFlushes += 1) >= 2) this.records.delete(id);
    }
  }

  /**
   * 合并到微任务：一次事务里注册 20 块只触发 1 次宿主渲染；
   * 且微任务一定晚于当前 React 提交、早于下一次 paint，所以既不报
   * "render 期间 setState"，也不会闪烁。
   */
  private schedule(): void {
    if (this.flushScheduled) return;
    this.flushScheduled = true;
    queueMicrotask(() => {
      this.flushScheduled = false;
      this.sweep();
      this.snapshot = [...this.records.values()].map((record) => record.entry);
      for (const listener of this.listeners) listener();
    });
  }
}

const stores = new WeakMap<object, NodeViewPortalStore>();

/** 每个 Editor 实例一份，随编辑器销毁被 GC，不需要显式清理。 */
export function nodeViewPortalStoreFor(owner: object): NodeViewPortalStore {
  let store = stores.get(owner);
  if (!store) {
    store = new NodeViewPortalStore();
    stores.set(owner, store);
  }
  return store;
}
```

要点：

- **`publish` 以 `Object.is` 判断快照身份**，所以快照必须是"变才新建"的对象。NodeView 侧负责做比较（见 3.3），store 不猜。
- **不提供 `getVersion()`**：宿主订阅的是 `getSnapshot`，版本号只会诱导「订阅版本号」的写法——那等于每次 flush 让整列表重渲染，正是 memo 要避免的。（这个字段在复审时被删掉了。）
- **`queueMicrotask` 而不是 rAF**：微任务在同一帧内、paint 之前执行，块插入不会空一帧；rAF 会晚一帧，快速滚动时能看到。
- **`sweep` 是兜底**，不是主路径。主路径必须是 NodeView 的 `destroy()` 调 `unpublish`。
- **`sweep` 要「两次脱离」才回收**：误删的代价是这块内容永久空白（NodeView 活着但已无注册条目，`publish()` 无处可写），而多等一次微任务的代价几乎为零。误删之后由 `isRegistered()` 自愈（见 3.3 的 `publish`）。

### 3.2 宿主：一个组件、N 个 portal、每块一个 ErrorBoundary

```tsx
// features/editor/public/node-view-portals/portal-host.tsx
import { Component, memo, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/core';
import { nodeViewPortalStoreFor, type NodeViewPortalEntry } from '@shared/lib/node-view-portal/store';

class PortalErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) {
    // 现状是每块一个独立 root，一块炸只白一块；迁移后必须显式保住这个性质。
    console.error('[node-view-portal] render failed', error);
  }
  render() { return this.state.failed ? null : this.props.children; }
}

// 必须与边界分成两层：在 Host 或 PortalView 的函数体里直接调 entry.render(),
// 异常会抛在边界**之外**（边界只是它的子元素），ErrorBoundary 收不到。
function PortalContent({ entry }: { entry: NodeViewPortalEntry }) {
  return <>{entry.render(entry.snapshot, entry.actions)}</>;
}

const PortalView = memo(function PortalView({ entry }: { entry: NodeViewPortalEntry }) {
  return <PortalErrorBoundary><PortalContent entry={entry} /></PortalErrorBoundary>;
}, (a, b) => a.entry.id === b.entry.id && a.entry.snapshot === b.entry.snapshot);

export function EditorNodeViewPortalHost({ editor }: { editor: Editor }) {
  const store = useMemo(() => nodeViewPortalStoreFor(editor), [editor]);
  const entries = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return (
    <>
      {entries.map((entry) => (
        // 只跳过「还没给出首份快照」的构造期条目。**不要**再判 isConnected：
        // portal 目标被短暂摘下文档时跳过渲染会卸载整棵子树（丢失内部状态），
        // 真正的泄漏由 store 的 sweep 负责回收。
        entry.snapshot !== undefined
          ? createPortal(<PortalView key={entry.id} entry={entry} />, entry.target, entry.id)
          : null
      ))}
    </>
  );
}
```

要点：

- `useSyncExternalStore` 的第三个参数是 server snapshot，jsdom/单测里必须给，否则会警告。
- **key 用 `entry.id`（实例 id），不能用属性值**。见 3.4(a)。
- **每块一个 ErrorBoundary 是硬要求**：现状的隔离性来自"N 个 root"，迁移后这份隔离必须显式补回来。
- **不要用 `entry.target.isConnected` 当渲染门槛**：目标短暂游离文档时（外壳搬容器、tab 迁移）跳过渲染，等于把这个块的 React 子树整个卸载，已加载的数据与面板状态全丢，挂回后还要等下一次 store 变化才恢复。

### 3.3 公共基类：把"每次 update 都重渲染"改成"变才发布"

```ts
// shared/lib/node-view-portal/react-portal-node-view.ts
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import type { Editor } from '@tiptap/core';
import type { ReactNode } from 'react';
import { nodeViewPortalStoreFor, type NodeViewPortalActions, type NodeViewPortalStore } from './store';

let sequence = 0;

export interface ReactPortalNodeViewOptions {
  node: ProseMirrorNode;
  editor: Editor;
  view: EditorView;
  getPos: () => number | undefined;
  className: string;
  dataType: string;
}

export abstract class ReactPortalNodeView<TSnapshot, TActions extends NodeViewPortalActions = NodeViewPortalActions>
  implements NodeView {
  readonly dom: HTMLElement;
  protected node: ProseMirrorNode;
  protected readonly editor: Editor;
  protected readonly view: EditorView;
  protected readonly actions: TActions;
  protected destroyed = false;
  private readonly nodeType: string;        // 首次传入的节点类型，即这个 NodeView 的契约
  private readonly store: NodeViewPortalStore;
  private published: TSnapshot | null = null;

  constructor(options: ReactPortalNodeViewOptions) {
    this.node = options.node;
    this.nodeType = options.node.type.name;
    this.store = nodeViewPortalStoreFor(options.editor);
    this.dom = document.createElement('div');
    this.dom.className = options.className;
    this.dom.dataset.type = options.dataType;
    this.dom.contentEditable = 'false';
    const base: NodeViewPortalActions = {
      remove: () => this.removeNode(),
      replace: (anchor) => this.replaceNode(anchor),
    };
    this.actions = Object.freeze(this.createActions(base)) as TActions;   // memo 的前提
    this.store.register({
      id: this.portalId,
      target: this.dom,
      snapshot: undefined,                    // 构造期还没快照，宿主必须跳过
      actions: this.actions,
      render: (snapshot, actions) => this.renderEntry(snapshot, actions),
    });
  }

  /** 只在"渲染需要变"时返回新对象。 */
  protected abstract snapshot(): TSnapshot;
  protected abstract renderSurface(snapshot: TSnapshot, actions: TActions): ReactNode;
  /** 换成另一个引用目标；各节点类型的选择器不同，只能由子类实现。 */
  protected abstract replaceNode(anchor: HTMLElement): void;

  /** 每次 node 更新后调用，不产生新快照就完全不惊动 React。 */
  protected publish(): void { /* 浅比较 + store.publish + 被 sweep 后自愈重注册 */ }

  /** 同一份 node 只归一化一次：attrs 引用稳定，memo 才有意义。 */
  protected normalizedAttrs<T>(normalize: (attrs: unknown) => T): T {
    if (this.attrsCache?.node !== this.node) {
      this.attrsCache = { node: this.node, value: normalize(this.node.attrs) };
    }
    return this.attrsCache.value as T;
  }

  update(node: ProseMirrorNode): boolean {
    if (node.type.name !== this.nodeType) return false;
    this.node = node;
    this.publish();
    this.afterUpdate();
    return true;
  }

  /**
   * 定位「当前这个 NodeView 自己对应的节点」——三个引用块原先各写一遍的那段守卫，
   * 现在只有这一份。返回 null 时调用方必须原地放弃写入。
   */
  protected resolveNode(): { pos: number; node: ProseMirrorNode } | null {
    if (this.destroyed || this.view.isDestroyed || !this.editor.isEditable) return null;
    const pos = this.getPos();
    if (pos === undefined) return null;
    const node = this.view.state.doc.nodeAt(pos);
    return node && node.type.name === this.nodeType ? { pos, node } : null;
  }

  protected patchAttrs(patch: Record<string, unknown>): void { /* 等值跳过 + setNodeMarkup */ }
  protected removeNode(): void { /* delete(pos, pos + nodeSize) */ }
  protected afterUpdate(): void {}
  protected onDestroy(): void {}

  destroy(): void {
    try { this.onDestroy(); } finally { this.store.unpublish(this.portalId); }  // 没有 unmount
  }
}
```

要点：

- `publish` 里的浅比较就是 3.1 的前置条件。**必须在 NodeView 内部完成比较**，不能让 store 去深比。
- `renderSurface` 由子类实现，通常是 `<TableReferenceContent {...snapshot} {...actions} />`。它不再是 JSX 的调用点，而是"描述怎么渲染"，引用固定。
- `destroy()` 里没有 React API 调用。**任何"推迟到宏任务"的需求随之消失。**
- **`update()` / `removeNode()` / `resolveNode()` / `patchAttrs()` 属于基类**：三份复制粘贴的代价不是行数，而是「在错的位置改文档」这类 bug 只会在其中一份里被修掉。子类只剩「快照长什么样」「怎么渲染」「换成什么」三件事，加一个可选的 `afterUpdate()`。

### 3.4 三个必须处理的细节

**(a) 需要强制重挂的地方，不能靠 portal key**

现状 `media-library-reference-node.tsx:72` 用 `key={`${notebookId}:${collectionId}`}` 在切换引用目标时强制重挂子树（重置内部状态）。迁移后 portal 的 key 必须是 `entry.id`，否则每次换目标都会重建 portal 目标、破坏 PM 的 DOM 归属。

做法：把 remount 语义放进快照，落在 `renderSurface` 返回的元素上（**不要额外套一层 `<div>`**——白多一个 DOM 节点，`.media-library-reference-node > section` 这类选择器会跟着改）：

```tsx
// renderSurface 里。key 换掉时 React 会连整棵 DOM 一起重建，效果与迁移前一致。
return <MediaLibraryReferenceContent
  key={`${snapshot.attrs.notebookId}:${snapshot.attrs.collectionId}`}
  {...snapshot} {...actions}
/>;
```

落地时配了一条用例把这个行为钉住：换 `collectionId` 后 `wrapper.querySelector('section')` 必须是新节点，只改 `relativePath` 则必须是同一个节点（见 §11 P3）。

**(b) 首帧时序：portal 内容晚一个微任务**

`publish()` 之后到 DOM 出现内容，中间隔一个微任务。影响两类代码：

- 依赖"dispatch 之后立刻查 DOM"的单测（需 `await Promise.resolve()`，或用 `await waitFor`）——**迁移时必须逐个检查断言时机**，这是最容易漏的回归点。
- `table-reference` 的 `collectLayoutSync()` 在 rAF 里找 `thead`。微任务先于 rAF，所以同一帧能找到；但 React 的提交若被并发调度推迟，首帧可能找不到 → 该帧不写 transform，下一帧自愈。可接受，但要写进注释。

**(c) 快照里不要放编辑器状态对象**

只放"渲染需要的最小字段"：`notebookId` / `collectionId` / `viewId` / `relativePath` / `editable` / `currentNotebookId`。**不要放 `node`、`editor`、`view`**——它们每次事务都可能是新对象，浅比较必然失败，memo 直接失效，退化成那 3.7ms。

---

## 4. 三个 NodeView 的迁移对照

| 文件 | 现在 | 迁移后 | 注意 |
|---|---|---|---|
| `work-documents-reference-node.tsx` | `createRoot(this.dom)` + `render()` 每次全量 | 继承基类；快照 = `{attrs, currentNotebookId, editable}` | 最简单，**先拿它试点** |
| `table-reference-node.tsx` | 同上 + 一整套 layout sync | 同上；**layout sync 代码一行不动** | `render()` 里同时更新快照与 breakout；`destroy()` 保持 `releaseLayoutSync(this)` |
| `media-library-reference-node.tsx` | 同上 + `key` 强制重挂 | 同上；`key` 挪到 `renderSurface` 返回的元素上（不加包裹节点） | 3.4(a) |

每个文件的删除清单（三份完全一样）：

```diff
-import { createRoot, type Root } from 'react-dom/client';
-import { I18nProvider } from '@/lib/i18n/provider';
-import { useAppLanguage } from '@features/preferences/public/runtime-api';

 class XReferenceNodeView implements ProseMirrorNodeView {
-  private readonly root: Root;
-  constructor(...) {
-    this.root = createRoot(this.dom);
-    this.render();
-  }
-  private render() { this.root.render(<XContent ... onRemove={() => this.removeNode()} />); }
-  destroy() { ... window.setTimeout(() => root.unmount(), 0); }
+  constructor(...) { ... }
+  update(node) { this.node = node; this.publish(); return true; }
+  destroy() { this.store.unpublish(this.id); }

 // Content 里删掉这层包装
-  const language = useAppLanguage();
-  return <I18nProvider language={language}><Content .../></I18nProvider>;
+  return <Content .../>;
```

回调（`onRemove` / `onReplace` / `onViewChange`）不再作为 props 每帧新建，改由基类 `actions` 提供，`removeNode` / `replaceNode` 挪进 NodeView。**这一条是 memo 能生效的关键，别只删 root 不删内联箭头函数。**

---

## 5. 分阶段落地

| 阶段 | 内容 | 估时 | 可独立上线 | 验收 |
|---|---|---|---|---|
| **P0** ✅ | ① 抽 `deferReactUnmount(root)` 单点，替换 3 处复制的 `setTimeout`；② `I18nProvider` 增加 `syncDocumentLang?: boolean`，节点级传 `false`（**整理阶段已连同调用方一起删除**，见 §11） | 0.5 天 | 是 | `<html lang>` 写入次数 20 → 1（MutationObserver 计数）；行为无变化 |
| **P1** ✅ | store + host + 基类；`markdown-editor` 挂宿主；**只迁 `work-documents-reference-node`** | 1.5 天 | 是（按 editor 实例开关） | I1–I6 全过；该块相关测试通过 |
| **P2** ✅ | 迁 `table-reference-node`（layout sync 不动） | 2 天 | 是 | 滚动探针 `run-layout-batching` 强制重排仍为 0.01/帧；`run-scroll-budget` rest 场景仍 0 次 |
| **P3** ✅ | 迁 `media-library-reference-node`；删掉 3 处 `setTimeout`、`deferReactUnmount` | 1.5 天 | 是 | I1 由 `rg` 验证；photowall 相关测试通过 |
| **P4** | 门禁与预算：新增测试（见 §6）+ `run-react-roots` 纳入脚本清单 | 1 天 | — | CI 有红灯能力 |

**顺序不可交换**：P1 必须先做，因为基类的形状只有在迁完一个真实 NodeView 之后才知道对不对；拿最复杂的 `table-reference` 首发，会把"架构问题"和"布局同步问题"混在一起查。

**P0 单独值不值得做**：值得。它是唯一"零架构改动、当天可上"的部分，且 `I18nProvider` 里那条 `document.documentElement.lang = ...` 是**每个块写一次全局属性**——20 个引用块就是开档时 20 次写 `<html>`，每次都会让全局样式匹配失效。这个收益不依赖后续任何阶段。

---

## 6. 测试清单（现有 1201 条测试里缺的部分）

现状**没有任何一条测试覆盖 portal 目标的生命周期**，这是本次迁移最大的风险敞口。必须新增：

| # | 用例 | 断言 |
|---|---|---|
| T1 | 插入 / 删除引用块 | 注册表 size 与文档内块数一致；DOM 无残留 |
| T2 | 在块前插入段落（触发 NodeView 位置变化，但 `update()` 返回 true） | 同一 wrapper、同一 id、不重建、内容不闪 |
| T3 | `setContent` 全量替换 | 旧 id 全部 `unpublish`，新 id 全部注册，一次 flush 完成 |
| T4 | 20 块中只改 1 块 attrs | `PortalView` 渲染次数 = 1（用计数器 prop 断言） |
| T5 | 某块内容抛错 | 该块空、其余 19 块正常（ErrorBoundary 生效） |
| T6 | `editor.destroy()` | `store.size === 0`；wrapper 内不再有渲染内容 |
| T7 | StrictMode 双挂载 | 注册表不重复、不泄漏、无 act 警告 |
| T8 | publish 后同步查 DOM | 断言时机改为 `await Promise.resolve()` 后能查到（把 3.4(b) 这个行为钉成契约） |

T4 与 T7 建议做成常驻回归；T2/T3 是这次迁移真正的正确性来源。

> 落地修订：原 I5 / T6 写的是查 `.editor-nodeview-portal` 元素。实际实现里 portal 直接挂到 NodeView 的 wrapper 上——多套一层容器会让 ProseMirror 的 DOM 归属更绕，且 wrapper 本来就是要放内容的地方。所以断言改为「注册表为空 + wrapper 内无内容残留」。

---

## 7. 性能预算（不退化即通过）

以 `.build/perf-scroll/run-react-roots.mjs` 的口径，20 块 × 20 行：

| 指标 | 现状 | 迁移目标（上限） |
|---|---|---|
| 装载 20 块 | 5.10ms | ≤ 5.5ms |
| 单块更新 | 0.20ms | ≤ 0.50ms |
| 全量更新 | 3.80ms | ≤ 4.50ms |
| 卸载 20 块 | 0.70ms | ≤ 0.60ms |

注意：**这不是一份"变快"的预算，是"不变慢"的预算。** 迁移的收益是维护性与正确性，不是帧预算——上一轮的实测已经证明这一点，不要再拿性能当立项理由。

---

## 8. 风险与处置

| 风险 | 触发条件 | 处置 |
|---|---|---|
| portal 目标游离 | NodeView 未 `unpublish`（未来新增 NodeView 忘了） | `sweep()` 兜底回收 + **被回收后 `publish()` 自动重新注册**（否则块永久空白）+ T6 断言。宿主**不**用 `isConnected` 当渲染门槛 |
| memo 失效，退化成 3.7ms | 快照里混入 `node` / `editor`，或回调仍内联 | 基类强制 `actions` 冻结；code review 检查 `renderSurface` 的 props 是否全部来自快照 |
| 单块异常放大成整块白屏 | 没有 ErrorBoundary | 每块一个 `PortalErrorBoundary`（3.2 已内置）+ T5 |
| 首帧拿不到 `thead` | React 并发提交推迟到 rAF 之后 | 该帧 no-op、下一帧自愈；注释说明，不额外 hack |
| 现有测试的同步断言失效 | T8 那个时序 | 迁移时逐条跑，把断言改成 `await Promise.resolve()`；这是预期内的改动，不算回归 |
| 双路径长期共存 | 开关一直不删 | 开关按 **editor 实例**粒度，P3 结束后**必须删除**；两套路径都活着比任何一套都糟 |

**回滚**：P1–P3 每阶段一个 editor 实例级开关 `useNodeViewPortals`（默认 false → P3 后默认 true → P4 删除）。回滚只需关开关，不涉及数据与序列化格式——**本方案不改任何 markdown 序列化**，这是它比"新增节点属性存高度"那类方案更安全的地方。

---

## 9. 什么情况下应该停下

如果出现下面任一情况，说明这套改造的性价比不成立，应该停在 P0：

- 三个 NodeView 里有一个必须在 `render()` 期间读 PM 的实时几何（现在没有，但未来可能加），portal 的微任务时序会让它读到上一帧的值；
- 团队无法保证"快照只含渲染字段"这条纪律——那么 memo 会持续失效，收益变成负数；
- 现有测试无法在合理成本内改完 T8 那类断言（说明测试对同步 DOM 的依赖过深，先补测试再谈重构）。

---

## 10. 一句话总结

**完整地做 = 删掉 3 个 `createRoot`、加 1 个宿主组件、把"每次更新就重渲染"改成"变才发布快照"。**

收益是：竞态源头消失（不再有 `unmount`）、i18n Provider 从 N 份降到 1 份、生命周期回到 React；代价是 1 个微任务的渲染延迟和一套必须守住的 memo 纪律。**性能上没有收益**，这一点已经有数据，不要重新论证。

---

## 11. 落地记录

### P0（2026-12-02，已完成）

- 新增 `shared/lib/defer-react-unmount.ts`，替换 3 处复制的 `setTimeout(() => root.unmount(), 0)`：`table-reference-node.tsx`、`work-documents-reference-node.tsx`、`media-library-reference-node.tsx`。（**P3 完成后该文件已删除**，见下文——它是过渡态，不是终态。）
- `lib/i18n/provider.tsx` 增加 `syncDocumentLang`（默认 `true`）。节点级两层 Provider（table-reference、work-documents）传 `false`，不再各自写 `<html lang>`。（P3 删掉节点级 Provider 之后这两个调用方随之消失；整理阶段把开关本身也删了——见 §11，现在 `provider.tsx` 相对基线只剩一行注释。）
- 验证：`tsc --noEmit` 干净；`lint` 无新增警告；editor / work-documents / media-library / multidimensional-table **1454 条**测试全过。
- 注意：`media-library-reference-node.tsx` 原本**没有** Provider，组件里直接 `useI18n()` —— 在独立 root 里它一直拿的是默认语言（`zh-CN`）。迁移到宿主后会继承真实语言，这是 P3 的附带修复。

### P1（2026-12-02，已完成，仅 `work-documents`）

新增：

- `shared/lib/node-view-portal/store.ts`：注册表、`queueMicrotask` 合并、`sweep()` 兜底回收。
- `shared/lib/node-view-portal/react-portal-node-view.ts`：基类，`publish()` 浅比较、`destroy()` 只注销。
- `features/editor/public/node-view-portals/portal-host.tsx`：`EditorNodeViewPortalHost`。
- `markdown-editor.tsx`：在 `editorMountRef` 兄弟位挂宿主。

迁移：`work-documents-reference-node.tsx` 从 100 行降到约 95 行，但结构从「自己建 root、每次 update 全量重渲染」变成「快照 + publish」；`useAppLanguage` / `I18nProvider` / `createRoot` / `deferReactUnmount` 四个依赖全部移除。

新增测试 18 条，分三层；之后每个阶段都在往里补。下表是这三个文件做完后的最终条数——另有 `table-reference-node.test.tsx` 3 条、`media-library-reference-node.test.tsx` 4 条，本次迁移合计 **35 条**：

| 文件 | 覆盖 |
|---|---|
| `portal-host.test.tsx`（复审后 16 条） | 注册渲染、首份快照前跳过、等值快照不重渲染、单块更新不牵连他块、destroy 注销、单块抛错隔离、wrapper 移动不重建、漏注销时 sweep 回收、**短暂脱离不丢内容**、**被 sweep 后能自愈**、actions 引用稳定、节点自有回调合并进同一份冻结对象、StrictMode 双挂载 |
| `portal-node-view.integration.test.tsx`（9 条） | 真实 ProseMirror：建 view、`update()` 不重建 wrapper、`setContent` 全量替换后收敛、`editor.destroy()` 清空注册表、删一块不影响另一块、actions 稳定；**整理阶段补 3 条**：`actions.remove()` 真删自身、只读期间写入被忽略、`update()` 拒收异类节点 |
| `work-documents-reference-node.test.tsx`（3 条） | 真实 `WorkDocumentsReference` 扩展：内容渲染进 wrapper、attrs 变更后重渲染、销毁后注册表归零 |

**测试抓到两个设计缺陷（都已修）**：

1. **ErrorBoundary 位置错了**。第一版把 `entry.render(...)` 写在 `PortalView` 的函数体里，边界只是它的子元素——异常抛在边界**之外**，「单块抛错只白一块」的隔离根本没生效。拆出 `PortalContent` 层后正确。
2. **构造期注册的快照是 `undefined`**。NodeView 在基类构造函数里注册，此时子类字段还没赋值；宿主必须跳过 `snapshot === undefined` 的条目，否则首帧会拿空快照渲染并抛错。

**架构门禁**：首次跑 `check-architecture.mjs` 报 `+ cycle:editor<->work-documents`，按上文把 store / 基类下沉到 `shared/lib` 后通过（存量 228/228 条引用、30/30 对双向依赖不变）。

### P1 收尾（2026-12-02，§6 清单补齐 + 两处健壮性修正）

按 §6 的 T1–T8 逐条核对，缺三条，已补；顺带修掉两个只在极端时序下才会炸的问题。测试从 18 条增到 **23 条**。

| 新增用例 | 覆盖 |
|---|---|
| 20 块中改 1 块 → `renderSurface` 次数 +1 | T4 的真实规模（原来只用了 2 块，测不出「整列表重渲染」） |
| StrictMode 双挂载 | T7：注册表不重复、内容照常渲染 |
| `setContent` 全量替换 | T3：替换后注册表收敛到新文档，无陈旧条目、无残留内容 |
| wrapper 只脱离一次 → 条目保留且内容自愈 | sweep 误删保护（见修正 1） |
| `onDestroy()` 抛错 → 仍然注销 | destroy 契约（见修正 2） |

**修正 1：`sweep()` 从「一次脱离就回收」改为「连续两次 flush 都脱离才回收」。**
代价不对称：误删时 NodeView 还活着，但注册表里已经没有它，后续 `publish()` 无处可写 ⇒ 这块内容**永久空白**，只有重建 NodeView 才能恢复；而多等一次 flush 回收一个漏注销条目，代价几乎为零。编辑器整块被临时摘下文档（重挂、离屏复用）时，单次脱离并不代表泄漏。

**修正 2：`destroy()` 用 `try/finally` 包住子类清理。**
`onDestroy()` 抛错原本会跳过 `unpublish()`，条目留在注册表里继续给一个已死的目标建 portal。现在清理失败也不影响注销。

**偏差记录**：§8 写的是「每阶段配一个 `useNodeViewPortals` 开关用于回滚」。P1 没有实现这个开关——只迁了一个 NodeView，开关等于让两套路径长期共存，而这正是 §8 自己列为风险的事。回滚方式改为整段 revert：新增 3 个文件（store / 基类 / 宿主）+ `markdown-editor.tsx` 一处挂载 + 1 个 NodeView 改写，边界清晰。

**验收（2026-12-02 复跑）**：

- `tsc --noEmit` 干净；`eslint` 对新文件无告警；`check-frontend-debt` 通过（新千行文件 0）。
- `check-architecture` 通过：存量 228/228 条引用、30/30 对双向依赖。
- 回归 **170 个测试文件 / 1482 条**全过（`features/editor`、`features/work-documents`、`features/media-library`、`features/multidimensional-table`、`shared/lib`），其中 P1 新增 23 条；下游 `features/document`（真实渲染 `markdown-editor`）**39 文件 / 270 条**全过。
- 全量 `vitest run`：**611 文件 / 4758 条通过 + 1 条 expected fail**，无新增失败。
- I1 复核（NodeView 范围）：`work-documents-reference-node.tsx`、`table-reference-node.tsx`、`media-library-reference-node.tsx` 三个 NodeView 均已无 `createRoot(` / `deferReactUnmount`，`shared/lib/defer-react-unmount.ts` 已删除。（`features/editor` 下另有 slash menu、frontmatter 等 5 处独立 root，属 §1「不在目标内」的那一类。）


### P2（2026-12-02，已完成，`table-reference`）

迁移思路与 P1 相同，**layout sync 的读写分离与观察器代码一行未动**——这是这次迁移的硬约束：`collectLayoutSync` / `applyLayoutSync` / `clearBreakout` / `clearEditorLayout` / `requestLayoutSync` / `releaseLayoutSync` 与模块级 `pendingLayoutSyncs` 全部原样保留，改动只发生在「谁持有 React」。

| 改动点 | 迁移前 | 迁移后 |
|---|---|---|
| React 生命周期 | `createRoot(this.dom)` + 每次 `render()` 全量重渲染 | 继承 `ReactPortalNodeView`，`update()` → `publish()` |
| 销毁 | `destroy()` 里 `deferReactUnmount(root)` | `onDestroy()` 只断观察器 / 解绑监听 / `releaseLayoutSync` / `clearEditorLayout`，注销交给基类 |
| i18n | 节点级 `<I18nProvider language={useAppLanguage()} syncDocumentLang={false}>` | 继承编辑器所在树（少一份 Provider） |
| 回调节奏 | `render()` 里内联 `onViewChange` / `onRelativePathChange` / `onReplace` / `onRemove` | `createActions()` 一次冻结：`viewChange` / `relativePathChange` 加基类的 `remove` / `replace` |
| 快照 | 无（每次 update 都重渲染） | `{ attrs, currentNotebookId, editable }`，attrs 按 node 实例缓存 |

**判断逻辑没有搬家**：`updateAttrs`（视图切换 / 相对路径写回）仍然是 NodeView 的方法，只是现在由 `actions` 调用；`breakout` 判定仍然读 `this.dom.parentElement === this.view.dom`。

新增 `table-reference-node.test.tsx`（3 条）：真实 `TableReference` 扩展 + 真实编辑器，验证内容渲染进 wrapper、attrs 变更后重渲染、销毁后注册表归零（数据层用 mock 打空，不会把整张 `TableDocumentView` 拖进测试）。

**验收（2026-12-02 复跑）**：

- `tsc --noEmit` 干净；`eslint` 无新增问题（1 条 `no-misused-promises` warning 是既有的 `onClick={openOriginal}`）；`check-architecture` 通过（228/228、30/30）。
- `run-layout-batching`：`batched` 模式 **forcedReads 0.01/帧**、sync 6.1ms；对照组 `interleaved` 为 3.00/帧、18.9ms —— 与迁移前同口径一致。
- `run-scroll-budget`：`rest` 场景 **caretReads 0**（60 帧）。
- 回归：`features/multidimensional-table` + `features/editor` **164 文件 / 1443 条**全过（其中新增 3 条）；全量 `vitest run` **612 文件 / 4761 条通过 + 1 条 expected fail**，无新增失败。

### P3（2026-12-02，已完成，`media-library`）

「3 处 `setTimeout`」的最后一处。迁完之后 `shared/lib/defer-react-unmount.ts` 整体删除——那个文件存在的唯一理由就是兜住这三个 NodeView 的同步 `root.unmount()`，现在没有 root 可卸载了。

| 改动点 | 迁移前 | 迁移后 |
|---|---|---|
| React 生命周期 | `createRoot(this.dom)` + 每次 `render()` 全量重渲染 | 继承 `ReactPortalNodeView`，`update()` → `publish()` |
| 销毁 | `destroy()` 里 `deferReactUnmount(root)` | `onDestroy()` 只解绑 `editability-change` 监听，注销交给基类 |
| 回调节奏 | `render()` 里内联的两个箭头（`onRemove` / `onReplace`）+ 字段 `handleRelativePathChange` | `createActions()` 一次冻结：`relativePathChange` 加基类的 `remove` / `replace` |
| 快照 | 无（每次 update 都重渲染） | `{ attrs, currentNotebookId, editable }`，attrs 按 node 实例缓存 |
| 切换目标时的重挂 | 组件上 `key={notebookId:collectionId}` | 同一条 key，挪到 `renderSurface` 返回的元素上（§3.4(a)） |
| i18n | 组件里 `useI18n()`，但**没有 Provider**，独立 root 里恒为默认语言 | 继承编辑器所在树，跟随真实语言（这是 P0 记录过的附带修复，至此生效） |

**`key` 为什么必须留在快照层**：portal 的 key 是 `entry.id`（实例 id），换成属性值会让「切换引用目标」变成「重建 portal 容器」，ProseMirror 的 DOM 归属随之错乱。所以重挂语义只能放在 `renderSurface` 返回的元素上——React 换 key 时会连整棵 DOM 一起重建，效果与迁移前完全一致。

新增 `media-library-reference-node.test.tsx`（4 条）：内容渲染进 wrapper、attrs 变更后重渲染、**换 `collectionId` 会换掉整棵 DOM 而只改 `relativePath` 不会**（把上面这条契约钉住）、销毁后注册表归零。第 3 条做过反向验证：把 `key` 改成常量后该用例立即失败。

**验收（2026-12-02 复跑）**：

- `tsc --noEmit` 干净；`eslint` 0 error（7 条 warning 全部落在我未触碰的 surface 组件上，为既有问题）；`check-architecture` 通过（228/228、30/30）；`check-frontend-debt` 通过。
- `run-layout-batching`：`batched` **forcedReads 0.01/帧**、sync 4.6ms；`interleaved` 3.00/帧、18.3ms。
- `run-scroll-budget`：`rest` 场景 **caretReads 0**。
- `run-react-roots`（§7 口径，20 块 × 20 行，同一次运行内对比）：

  | 指标 | `independent-roots`（迁移前形态） | `portals+memo`（迁移后形态） |
  |---|---|---|
  | 装载 20 块 | 6.5ms | 6.1ms |
  | 单块更新 | 0.30ms | 0.30ms |
  | 全量更新 | 5.0ms | 5.3ms |
  | 卸载 20 块 | 0.9ms | 0.8ms |

  **结论：同口径等值，没有变快也没有变慢**——与 §7 的定性一致。注意这一列绝对值比 §7 表格里的基线（5.10 / 0.20 / 3.80 / 0.70）整体高 20%~30%，连**本次完全没碰的 `independent-roots` 也一起变高**，说明是测量环境差异（机器负载），不是迁移引入的；跨次运行比绝对值没有意义，只在同一次运行内比两组。
- 回归：`features/media-library` + `features/editor` + `features/multidimensional-table` + `features/work-documents` + `shared/lib` **172 文件 / 1489 条**全过（其中新增 4 条）；全量 `vitest run` **613 文件 / 4765 条通过 + 1 条 expected fail**，无新增失败。

### 复审（2026-12-02，三个 NodeView 全部迁完后整体 review）

复审不只看代码是否跑通，重点看「迁移前由 N 个独立 root 天然提供的性质，收归一棵树之后靠什么补回来」。找出两个真缺陷，都属同一类：**块会永久空白**。第一个是这次迁移新引入的，第二个是设计文档里已经点明代价不对称、但只补了一半的那个洞。

**缺陷 1：宿主用 `entry.target.isConnected` 当渲染门槛（本次迁移引入）**

`createPortal` 的目标短暂脱离文档时（外壳换容器、tab 迁移、整块编辑器被搬动），宿主会跳过这个条目。跳过 = 返回 `null` = **React 把这棵子树卸载**：媒体库已加载的记录、筛选面板开关、照片墙滚动位置全丢；目标挂回后还要等下一次 store 变化才会重新渲染。修法：去掉 `isConnected`，只保留「快照未就绪则跳过」；真正的泄漏交给 `sweep()`。往游离节点里 portal 是合法的，它随 target 一起回到文档。

**缺陷 2：`sweep()` 误删之后没有任何恢复路径**

`sweep()` 连续两次 flush 都脱离才回收（P1 已按「误删代价不对称」改成两次），但回收之后：NodeView 还活着、`destroy()` 没被调用、后续 `publish()` 写进一个不存在的条目 → 静默 no-op → 块永久空白。修法：`store.isRegistered(id)` + 基类 `publish()` 发现条目不在就 `registerEntry()` 重新注册，一次 `update()` 即可自愈。

两条都为它们配了会失败的用例，并做过反向验证（把修复撤掉，对应用例立即红）：

- `keeps the rendered content across a transient detach, not just the registry entry`
- `re-registers a swept entry on the next publish instead of staying blank forever`

顺带把 `media-library` 里的组件名从 `MediaLibraryReferenceSurface` 改成 `MediaLibraryReferenceContent`，与另两个 NodeView 对齐——组件名不该占用「迁移后的核心名词」。（那个名词后来也换掉了，见下一节。）

**顺手清掉的死代码**：`NodeViewPortalStore.getVersion()` 与它背后的 `version` 计数器。宿主用的是 `getSnapshot`，这个字段只被自增、从没被读过；留着还会诱导后来者用「订阅版本号」的写法（那等于每次 flush 让整列表重渲染，正是 memo 要避免的）。

**一个待决项**：`I18nProvider` 的 `syncDocumentLang` 现在**没有调用方传 `false`** 了——它当初是为节点级 Provider 加的，P3 把节点级 Provider 全删了。删掉能少一个开关（P0 的收益已经由架构直接保证：只剩应用根一处 Provider 写 `<html lang>`），保留则是一条「嵌套 Provider 不得写全局属性」的显式契约。→ 下一节处理掉了。

复审后回归：`features/editor` + `features/media-library` + `features/multidimensional-table` + `features/work-documents` + `shared/lib` **172 文件 / 1491 条**全过；`tsc` 干净；`eslint` 无新增问题。

### 整理（2026-12-02，功能不再变，只收结构）

迁移做完、复审做完，代码能跑、测试也全绿，剩下的是「以后谁来读这段代码」的问题。四件事：

**(1) `Surface` 这个词在这份代码里已经有主了。** `features/workspace` 的领域名词就是 surface：`WorkspaceSurfaceKind`、`surfaceId`、`openSurfaceAtPosition`、`features/surface/surface-host-view.tsx`。而这次新建的 `shared/lib/node-view-surface/` 导出了 `SurfaceEntry` / `SurfaceActions` / `SurfaceStore`，宿主文件又叫 `surface-host.tsx`——`table-reference-node.tsx` 里甚至**同时**出现 `SurfaceActions`（这次新增）和 `openSurfaceAtPosition`（原有），同一个文件里 "surface" 指两个东西。`shared/lib` 是全局层，这种撞名会被后来者当成同族概念引用。

改名不是纯审美：把「注册表条目」叫成 `NodeViewPortal*` 之后，名字本身就说清了机制（内容经 portal 渲染进 NodeView 的 wrapper），也和宿主目录 `node-view-portals/` 对齐。

| 迁移后（旧） | 现在 |
|---|---|
| `shared/lib/node-view-surface/surface-store.ts` | `shared/lib/node-view-portal/store.ts` |
| `SurfaceStore` / `SurfaceEntry` / `SurfaceActions` | `NodeViewPortalStore` / `NodeViewPortalEntry` / `NodeViewPortalActions` |
| `surfaceStoreFor()` | `nodeViewPortalStoreFor()` |
| `ReactSurfaceNodeView` | `ReactPortalNodeView` |
| `features/editor/public/node-view-portals/surface-host.tsx` | `.../portal-host.tsx`（`SurfaceBoundary` → `PortalErrorBoundary`、`SurfaceView` → `PortalView`、`SurfaceContent` → `PortalContent`） |

**(2) 三份逐字重复的 NodeView 管线收进基类。** 三个引用块各自写了一遍：`update()` 里的类型名判断、`destroyed || view.isDestroyed || !isEditable` 守卫、`getPos()` + `nodeAt()` + 类型再校验、`removeNode()` 的 `delete(pos, pos+nodeSize)`。行数不是主要问题——问题是**这四段出错的方式完全一致**（都发生在「在错的位置改文档」这条最危险的路径上），复制三份意味着修 Bug 只修一份。现在：

| 收进基类 | 说明 |
|---|---|
| `update()` | 类型契约取首次传入的 `node.type.name`，不再三处各写一个字符串字面量 |
| `resolveNode()` | 定位 + 只读/销毁/类型三重守卫，唯一实现 |
| `patchAttrs(patch)` | 等值跳过（原只有 `table-reference` 有）+ `setNodeMarkup` |
| `normalizedAttrs(normalize)` | 按节点实例缓存归一化结果——快照 attrs 引用稳定是 memo 的前提，这条不变式原先三处各写一遍 |
| `removeNode()` | 默认实现即删除自身，三个块行为本来就一致 |
| `afterUpdate()` | 新增扩展点：`table-reference` 的 layout sync 需要「节点变了之后再量一次」 |

效果：`work-documents` 189 行、`table-reference` 510 行、`media-library` 694 行（迁移完成时分别是 214 / 548 / 729）。子类现在只剩三件事：快照长什么样、怎么渲染、换成什么。

**一处顺带的行为变化**：`media-library` 的 `relativePathChange` 以前等值也会 `setNodeMarkup`（一次空事务要重排 + 重算装饰），现在与 `table-reference` 一致地跳过等值写入。

**(3) 删掉 `syncDocumentLang`。** 复审记下的待决项：它是 P0 为节点级 Provider 加的，P3 把节点级 Provider 全删后已无人传 `false`。删完 `lib/i18n/provider.tsx` 相对基线只剩一行注释（说明「这里必须是唯一写入点，别再嵌套 Provider」）——净代码改动为零，等于把 P0 的那半件工作原路撤回。

**(4) 新增 3 条用例，钉住刚收进基类的那三段。** 收拢重复代码不等于免费：原来「改错了只影响一个块」，现在「改错了影响三个」。所以补了 `portal-node-view.integration.test.tsx`：

- `deletes its own node through the shared remove action`（actions.remove 走真实事务，节点消失、注册表归零）
- `ignores write actions while the editor is read-only`（只读守卫；反向验证过：把 `!editor.isEditable` 从 `resolveNode` 拿掉，此条立即红）
- `refuses an update carrying a node of another type`（`update()` 类型契约，直接对实例断言）

整理后验收：`tsc` 干净；`eslint` 0 error（warning 全是既有）；`check-architecture` 228/228 引用 / 30/30 双向依赖；债务门禁通过（新千行文件 0）；`features/editor` + `media-library` + `multidimensional-table` + `work-documents` + `shared/lib` + `lib` 全绿；两个性能探针**未受影响**（本次没有触碰任何渲染路径，`run-layout-batching` 与 `run-scroll-budget` 的数字与 P3 后同口径）。

### 尚未做

- 真机（WKWebView）体感未验证——本方案不改变帧预算，§7 的实测也印证了这一点，预期无差别。
- §6 的 T1–T8 目前是手写用例，还没接进 CI 的常驻清单（属 P4）。
