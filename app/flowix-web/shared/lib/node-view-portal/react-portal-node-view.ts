import type { ReactNode } from 'react';
import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import {
  nodeViewPortalStoreFor,
  type NodeViewPortalActions,
  type NodeViewPortalStore,
} from './store';

let sequence = 0;

export interface ReactPortalNodeViewOptions {
  /** 首次交给 NodeView 的节点；其类型名即这个 NodeView 的唯一契约。 */
  node: ProseMirrorNode;
  editor: Editor;
  view: EditorView;
  getPos: () => number | undefined;
  /** NodeView wrapper 的 class，例如 `table-reference-node`。 */
  className: string;
  /** 与既有实现保持一致的 `data-type`。 */
  dataType: string;
}

/**
 * 用 React 渲染内容的 NodeView 基类。
 *
 * 职责边界：
 * - 它**不持有 React root**，只往 NodeViewPortalStore 里注册「我这一块要渲染什么」；
 * - `destroy()` 只注销，不调用任何 React API，因此不存在「在 React 提交期卸载
 *   另一个 root」的竞态；
 * - `update()` 之后由基类调用 `publish()`，快照没变就完全不惊动 React
 *   （这是 memo 生效的前提，见 store.ts 的注释）。
 *
 * 这里还收着三个引用块逐字重复的那部分管线：定位自身节点、可编辑性守卫、
 * 删除自身、改自身 attrs。它们出错的方式完全一致（都是「在错的位置改文档」），
 * 所以只允许有一份实现。
 *
 * 子类注意：`createActions()` 会在基类构造函数里被调用，此时子类字段尚未初始化，
 * 里面只能使用原型方法，不能读 `this.node` 之类的实例字段。
 */
export abstract class ReactPortalNodeView<
  TSnapshot,
  TActions extends NodeViewPortalActions = NodeViewPortalActions,
> implements NodeView {
  readonly dom: HTMLElement;

  protected node: ProseMirrorNode;
  protected readonly editor: Editor;
  protected readonly view: EditorView;
  protected readonly actions: TActions;
  protected destroyed = false;

  private readonly getPos: () => number | undefined;
  /** NodeView 只负责一种节点：首次传入的节点类型即契约，`update()` 据此拒绝换类型。 */
  private readonly nodeType: string;
  private readonly portalId: string;
  private readonly store: NodeViewPortalStore;
  private lastSnapshot: TSnapshot | null = null;
  private hasSnapshot = false;
  /** `normalizedAttrs()` 的缓存；按节点实例失效。 */
  private attrsCache: { node: ProseMirrorNode; value: unknown } | null = null;
  /** register 的渲染出口；构造期字段还没初始化，所以外面再包一层惰性调用。 */
  private readonly renderEntry = (snapshot: unknown, actions: NodeViewPortalActions): ReactNode =>
    this.renderSurface(snapshot as TSnapshot, actions as TActions);

  constructor(options: ReactPortalNodeViewOptions) {
    this.node = options.node;
    this.nodeType = options.node.type.name;
    this.editor = options.editor;
    this.view = options.view;
    this.getPos = options.getPos;
    this.portalId = `nodeview-portal-${(sequence += 1)}`;
    this.store = nodeViewPortalStoreFor(options.editor);

    this.dom = document.createElement('div');
    this.dom.className = options.className;
    this.dom.dataset.type = options.dataType;
    // 嵌入块对编辑器不可编辑，同时这个属性也是 stable-caret 判断
    // 「这是块自己在写样式」的边界（见 stable-caret 的 isEmbedSelfSync）。
    this.dom.contentEditable = 'false';

    const base: NodeViewPortalActions = {
      remove: () => this.removeNode(),
      replace: (anchor) => this.replaceNode(anchor),
    };
    // 冻结：这些回调会作为 props 传给 memo 组件，被就地改写会破坏引用稳定性契约。
    this.actions = Object.freeze(this.createActions(base)) as TActions;

    this.store.register({
      id: this.portalId,
      target: this.dom,
      // 构造期子类字段还没赋值，首份快照由子类构造函数的末尾通过 publish() 提供。
      snapshot: undefined,
      actions: this.actions,
      // 不能在 super() 里直接读 this.renderEntry：字段初始化在 super() 之后。
      render: (snapshot, actions) => this.renderEntry(snapshot, actions),
    });
  }

  /** 渲染所需的不可变快照；只要是「变才新建对象」，等于自动做了变更检测。 */
  protected abstract snapshot(): TSnapshot;

  protected abstract renderSurface(snapshot: TSnapshot, actions: TActions): ReactNode;

  /** 打开「换成另一个引用目标」的选择器。各节点类型的目标不一样，只能由子类实现。 */
  protected abstract replaceNode(anchor: HTMLElement): void;

  /** 需要额外回调（例如切换视图、改相对路径）的子类在这里扩展，返回值必须冻结且稳定。 */
  protected createActions(base: NodeViewPortalActions): TActions {
    return base as TActions;
  }

  /**
   * 按节点实例缓存归一化后的 attrs。
   *
   * 快照里的 attrs 引用必须稳定，否则 `memo` 每次都比不等；而 `normalize*` 每次
   * 调用都会造新对象，所以只能「同一份 node 只归一化一次」。这条不变式原先在三个
   * NodeView 里各写一遍，是快照机制最容易在复制粘贴中丢掉的一条。
   */
  protected normalizedAttrs<T>(normalize: (attrs: unknown) => T): T {
    if (this.attrsCache?.node !== this.node) {
      this.attrsCache = { node: this.node, value: normalize(this.node.attrs) };
    }
    return this.attrsCache.value as T;
  }

  /** 在 `update()` 或影响渲染的外部状态变化后调用。 */
  protected publish(): void {
    if (this.destroyed) return;
    const next = this.snapshot();
    const changed = !this.hasSnapshot || !shallowEqual(this.lastSnapshot, next);
    this.lastSnapshot = next;
    this.hasSnapshot = true;
    // 条目可能已被 sweep 回收（wrapper 连续两次 flush 都游离文档）。那种情况下
    // 这个 NodeView 还活着，却无处可写 —— 块会永久空白。重新注册是唯一能自愈的
    // 路径，而且必须在这里做：sweep 删条目时没法反过来通知 NodeView。
    if (!this.store.isRegistered(this.portalId)) {
      this.registerEntry();
      return;
    }
    if (changed) this.store.publish(this.portalId, next);
  }

  /**
   * 查出「当前这个 NodeView 自己对应的节点」。
   *
   * 返回 null 的三种情况都必须原地放弃写入：已被销毁、编辑器已销毁/只读、
   * 位置已被其他类型的节点占用（异步回调回来时文档可能已经变了）。
   */
  protected resolveNode(): { pos: number; node: ProseMirrorNode } | null {
    if (this.destroyed || this.view.isDestroyed || !this.editor.isEditable) return null;
    const pos = this.getPos();
    if (pos === undefined) return null;
    const node = this.view.state.doc.nodeAt(pos);
    return node && node.type.name === this.nodeType ? { pos, node } : null;
  }

  /** 把 attrs 的增量写回文档。等值写入会被跳过：一次空事务同样要重排、重算装饰。 */
  protected patchAttrs(patch: Record<string, unknown>): void {
    const resolved = this.resolveNode();
    if (!resolved) return;
    const unchanged = Object.keys(patch).every((key) => Object.is(resolved.node.attrs[key], patch[key]));
    if (unchanged) return;
    this.view.dispatch(
      this.view.state.tr.setNodeMarkup(resolved.pos, undefined, { ...resolved.node.attrs, ...patch }),
    );
  }

  /** 删除自身。三个引用块的行为完全一致，子类不需要再写一遍。 */
  protected removeNode(): void {
    const resolved = this.resolveNode();
    if (!resolved) return;
    this.view.dispatch(
      this.view.state.tr.delete(resolved.pos, resolved.pos + resolved.node.nodeSize).scrollIntoView(),
    );
  }

  update(node: ProseMirrorNode): boolean {
    if (node.type.name !== this.nodeType) return false;
    this.node = node;
    this.publish();
    this.afterUpdate();
    return true;
  }

  stopEvent(): boolean {
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    // 子类的清理即使抛错，也必须注销：否则 wrapper 已经从文档里摘掉，条目留在
    // 注册表里要靠 sweep 兜底，而且这期间宿主还会继续给一个死目标建 portal。
    try {
      this.onDestroy();
    } finally {
      this.store.unpublish(this.portalId);
    }
  }

  /** `update()` 里 publish 之后的附加动作：只放与 React 无关的副作用（如重量几何）。 */
  protected afterUpdate(): void {}

  /** 子类清理副作用（事件监听、观察器）的地方；不要在这里碰 React。 */
  protected onDestroy(): void {}

  private registerEntry(): void {
    this.store.register({
      id: this.portalId,
      target: this.dom,
      snapshot: this.lastSnapshot,
      actions: this.actions,
      render: (snapshot, actions) => this.renderEntry(snapshot, actions),
    });
  }
}

function shallowEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) return false;
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const keys = Object.keys(leftRecord);
  if (keys.length !== Object.keys(rightRecord).length) return false;
  return keys.every((key) => Object.is(leftRecord[key], rightRecord[key]));
}
