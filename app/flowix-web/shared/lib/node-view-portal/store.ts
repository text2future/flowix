import type { ReactNode } from 'react';

/**
 * NodeView 暴露给 React 侧的操作。
 *
 * 引用必须与 NodeView 实例同生命周期：这些函数作为渲染 props 传下去，一旦
 * 每次更新都新建，`memo` 立即失效，单块更新会退化成整列表重渲染
 * （实测 0.20ms → 3.70ms，见 docs/EDITOR-NODEVIEW-REACT-BOUNDARY-DESIGN-2026-12-02.md）。
 */
export interface NodeViewPortalActions {
  remove(): void;
  replace(anchor: HTMLElement): void;
}

export interface NodeViewPortalEntry {
  /** NodeView 实例级 id，同时用作 portal 的 key。不能用节点属性，否则换目标会重建目标元素。 */
  readonly id: string;
  /** portal 目标：NodeView 自己的 wrapper，挂载位置仍由 ProseMirror 决定。 */
  readonly target: HTMLElement;
  /**
   * 渲染所需的不可变快照。
   *
   * `undefined` 表示「尚未就绪」——NodeView 在构造函数里注册，此时子类字段
   * （node、attrs）还没赋值，宿主必须跳过它而不是拿空快照去渲染。
   */
  readonly snapshot: unknown;
  readonly actions: NodeViewPortalActions;
  /** 由 NodeView 提供、引用固定的渲染函数。 */
  readonly render: (snapshot: unknown, actions: NodeViewPortalActions) => ReactNode;
}

interface EntryRecord {
  entry: NodeViewPortalEntry;
  /** 连接过文档后又被摘除且未注销 —— 说明 NodeView 漏了 unpublish，需要兜底回收。 */
  wasConnected: boolean;
  /** 连续观察到「连接过、当前却脱离文档」的次数；重置条件是下一次 flush 时又连上了。 */
  detachedFlushes: number;
}

/**
 * 一个 Editor 实例一份的 NodeView 渲染注册表。
 *
 * 存在意义：这些 React 子树原先各自 `createRoot`，销毁时机落在 ProseMirror 的
 * 同步 `destroy()` 里，与 React 提交周期冲突。收归到编辑器自己的 React 树之后，
 * NodeView 只需要「报告我这里要渲染什么」，不再持有任何 React 生命周期。
 */
export class NodeViewPortalStore {
  private records = new Map<string, EntryRecord>();
  private listeners = new Set<() => void>();
  private snapshot: readonly NodeViewPortalEntry[] = [];
  private flushScheduled = false;

  register(entry: NodeViewPortalEntry): void {
    this.records.set(entry.id, { entry, wasConnected: entry.target.isConnected, detachedFlushes: 0 });
    this.schedule();
  }

  /** 快照没变就什么都不做。调用方负责保证「变才新建对象」。 */
  publish(id: string, snapshot: unknown): void {
    const record = this.records.get(id);
    if (!record || Object.is(record.entry.snapshot, snapshot)) return;
    this.records.set(id, { ...record, entry: { ...record.entry, snapshot } });
    this.schedule();
  }

  /** 条目是否还在。NodeView 用它判断自己是否被 sweep 回收过，需要重新注册。 */
  isRegistered(id: string): boolean {
    return this.records.has(id);
  }

  unpublish(id: string): void {
    if (!this.records.delete(id)) return;
    this.schedule();
  }

  getSnapshot = (): readonly NodeViewPortalEntry[] => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  /** 仅供测试与诊断：当前注册的 NodeView 数量。 */
  get size(): number {
    return this.records.size;
  }

  /**
   * 合并到微任务。
   *
   * - 一次事务里注册 20 块只触发一次宿主渲染；
   * - 微任务晚于当前 React 提交、早于下一次 paint，所以既不会在渲染期
   *   setState，也不会让块内容空一帧（rAF 会晚一帧，快速滚动时可见）。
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

  /**
   * 回收「已经进过文档、连续两次 flush 都脱离文档」的目标。
   *
   * 只在**曾经连接过**之后才回收：NodeView 在构造时注册，wrapper 由 ProseMirror
   * 随后插入文档，构造到插入之间的一次 flush 里 target 还是游离的。
   *
   * 为什么是连续两次而不是一次：误删的代价是这块 React 内容**永久空白**（NodeView
   * 还活着，但注册表里已经没有它，后续 publish 无处可写），而多等一次 flush 回收
   * 一个漏注销条目的代价几乎为零。编辑器整块被临时摘下文档（重挂、离屏复用）时，
   * 单次脱离并不代表泄漏。
   */
  private sweep(): void {
    for (const [id, record] of this.records) {
      if (record.entry.target.isConnected) {
        record.wasConnected = true;
        record.detachedFlushes = 0;
        continue;
      }
      if (!record.wasConnected) continue;
      record.detachedFlushes += 1;
      if (record.detachedFlushes >= 2) this.records.delete(id);
    }
  }
}

const stores = new WeakMap<object, NodeViewPortalStore>();

/** 每个所有者（编辑器实例）一份，随其被回收，不需要显式销毁。 */
export function nodeViewPortalStoreFor(owner: object): NodeViewPortalStore {
  let store = stores.get(owner);
  if (!store) {
    store = new NodeViewPortalStore();
    stores.set(owner, store);
  }
  return store;
}
