import { createElement, type ReactNode } from 'react';
import { NotePropertyImageValue } from '@features/document/public/property-value-inputs-api';
import { getPropertyEditKind } from '@features/document/public/frontmatter-editing-api';
import {
  parseVisibleFrontmatter,
  updateVisibleFrontmatterProperty,
} from '@features/document/public/frontmatter-model-api';
import { getWorkspaceMemoState } from '@features/memo/public/workspace-api';
import { toast } from '@/lib/toast';
import type { NodeViewPortalActions, NodeViewPortalStore } from '@shared/lib/node-view-portal/store';

/**
 * frontmatter 里「图片属性」这一格的 React 边界。
 *
 * 它是整个属性节点唯一需要 React 的部分。以前每格自己 `createRoot`，卸载发生在
 * ProseMirror 的同步 `destroy()` 里，和 React 提交周期打架。现在改成往
 * NodeViewPortalStore 登记一条：容器还是那个容器，内容由编辑器自己的 React 树
 * 渲染（`EditorNodeViewPortalHost`），本模块只负责「登记 / 发布快照 / 注销」。
 *
 * 抽成独立文件的另一个原因：frontmatter-node-view.ts 已在千行冻结名单里，
 * 任何续写都会被 check-frontend-debt 拦下。
 */

interface ImageValueSnapshot {
  key: string;
  value: unknown;
  notebook: { id: string; path: string } | undefined;
  disabled: boolean;
}

export interface FrontmatterImageValueContext {
  store: NodeViewPortalStore;
  yaml(): string;
  editable(): boolean;
  attachmentNotebookId(): string | undefined;
  declaredTypes(): unknown;
  /** 容器是否还在这个节点自己的 DOM 里。不能用 isConnected：NodeView 构造期整块还是游离的。 */
  containsInNode(container: HTMLElement): boolean;
  /** 把新的 yaml 字符串写回文档；定位与 dispatch 由节点视图负责。 */
  writeYaml(yamlContent: string): void;
  errorMessage(error: unknown): string;
}

/** 图片值不需要「删除 / 更换节点」，但 portal 条目要求字段存在；共用一份冻结实现。 */
const FROZEN_ACTIONS: NodeViewPortalActions = Object.freeze({
  remove: () => {},
  replace: () => {},
});

let sequence = 0;

export class FrontmatterImageValues {
  private readonly entries = new Map<HTMLElement, { id: string; snapshot: ImageValueSnapshot }>();

  constructor(private readonly context: FrontmatterImageValueContext) {}

  /** 为容器登记一条 portal 条目。渲染函数与动作引用稳定，变的只有快照。 */
  mount(container: HTMLElement, propertyKey: string): void {
    const id = `frontmatter-image-${(sequence += 1)}`;
    const snapshot = this.snapshot(propertyKey);
    this.entries.set(container, { id, snapshot });
    this.context.store.register({
      id,
      target: container,
      snapshot,
      actions: FROZEN_ACTIONS,
      // 快照里带 key：同一个容器换内容后可能承载另一个属性，onChange 必须跟着走。
      render: (values: unknown): ReactNode => {
        const { key, value, notebook, disabled } = values as ImageValueSnapshot;
        return createElement(NotePropertyImageValue, {
          value,
          notebook,
          disabled,
          onChange: (paths: string[]) => this.applyChange(key, paths),
        });
      },
    });
  }

  /** 可编辑性、附件笔记本、属性值任何一项变化后调用；等值不惊动 React。 */
  refresh(): void {
    for (const entry of this.entries.values()) {
      const next = this.snapshot(entry.snapshot.key);
      const previous = entry.snapshot;
      if (
        previous.key === next.key
        && previous.disabled === next.disabled
        && previous.notebook === next.notebook
        && previous.value === next.value
      ) continue;
      entry.snapshot = next;
      this.context.store.publish(entry.id, next);
    }
  }

  /** 容器已经离开节点 DOM（或被整块重建）时注销。 */
  dispose(all: boolean): void {
    for (const [container, entry] of this.entries) {
      if (!all && this.context.containsInNode(container)) continue;
      this.context.store.unpublish(entry.id);
      this.entries.delete(container);
    }
  }

  private snapshot(key: string): ImageValueSnapshot {
    const properties = parseVisibleFrontmatter(this.context.yaml()).properties;
    const current = properties.find((item) => item.key === key);
    const notebookId = this.context.attachmentNotebookId();
    return {
      key,
      value: current?.value,
      notebook: getWorkspaceMemoState().notebooks.find((item) => item.id === notebookId),
      disabled: !this.context.editable(),
    };
  }

  private applyChange(key: string, paths: string[]): void {
    if (!this.context.editable()) return;
    const yaml = this.context.yaml();
    const current = parseVisibleFrontmatter(yaml).properties.find((item) => item.key === key);
    if (!current || getPropertyEditKind(current.key, current.value, false, this.context.declaredTypes()) !== 'Image') return;
    try {
      this.context.writeYaml(updateVisibleFrontmatterProperty(yaml, current.key, current.key, paths, 'Image'));
    } catch (error) {
      toast.error(this.context.errorMessage(error));
    }
  }
}
