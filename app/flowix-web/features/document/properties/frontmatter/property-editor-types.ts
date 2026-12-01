// 属性编辑状态机的类型契约。
//
// 单独一份是为了让 `ActivePropertyEdit` 的消费方（NodeView / 保存回调）能只依赖
// 类型而不依赖 1000 行的实现文件，也避免实现文件继续膨胀。

import type { PropertyKind } from '@features/document/public/property-model-api';
import type { PropertyEditKind } from './property-editor-parts';

export type PropertyEditTarget = 'key' | 'value';

export interface PropertyEditControl {
  dom: HTMLElement;
  focusTarget: HTMLElement;
  getValue: () => string;
  storageKind: PropertyKind | 'Boolean';
  destroy?: () => void;
}

export interface ActivePropertyEdit {
  property: { key: string; value: unknown };
  target: PropertyEditTarget;
  initialValue: string;
  initialKind?: PropertyEditKind;
  kind?: PropertyEditKind;
  popover: HTMLElement;
  control: PropertyEditControl;
}

export interface PropertyEditorOptions {
  ownerDocument: Document;
  isEditable: () => boolean;
  getYaml: () => string;
  getDeclaredTypes: () => unknown;
  onSave: (edit: ActivePropertyEdit) => void;
}
