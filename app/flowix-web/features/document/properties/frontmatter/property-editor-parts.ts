// 属性编辑器的 DOM 零件：元素构造、内联图标、chip、日期输入岛、以及「按属性键
// 推断该用哪种编辑控件」这类纯查询。
//
// 与 property-editor.ts 分开的原因：这些函数不持有编辑状态、不认识 popover 生命
// 周期，编辑器类只是它们的调用方；混在一个文件里会让「状态机」和「怎么画一个
// chip」互相淹没，也让这个文件长期卡在千行冻结线上。

import { createElement as createReactElement, useState } from 'react';
import type { I18nKey } from '@/lib/i18n';
import { stableTextHue } from '@/lib/color';
import type { NoteColor } from '@/lib/note-colors';
import { PROPERTY_KINDS, resolvePropertyPreset, type PropertyKind } from '@features/document/public/property-model-api';
import { resolvePropertyType, toFrontmatterPropertyInput } from '@features/document/public/property-model-api';
import { DateValueInput } from '@features/document/public/property-value-inputs-api';
import { getPropertyPresets } from '@features/properties/public/preset-api';

export function createElement<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export const PROPERTY_EDIT_POPOVER_WIDTH = 320;
export const PROPERTY_EDIT_KINDS = PROPERTY_KINDS;
let frontmatterTagSuggestionListId = 0;

/** 每个 tag 编辑控件的 suggestion list 需要唯一 id（aria-controls 关联）。 */
export function nextTagSuggestionListId(): number {
  frontmatterTagSuggestionListId += 1;
  return frontmatterTagSuggestionListId;
}
export type PropertyEditKind = PropertyKind;
export const FLOWIX_COLOR_LABEL_KEYS: Record<NoteColor, I18nKey> = {
  red: 'document.color.red',
  orange: 'document.color.orange',
  yellow: 'document.color.yellow',
  green: 'document.color.green',
  cyan: 'document.color.cyan',
  blue: 'document.color.blue',
  gray: 'document.color.gray',
};

export function resolveRuntimePropertyPreset(key: string) {
  return resolvePropertyPreset(
    key,
    getPropertyPresets(),
  );
}

export function getPropertyEditKind(
  key: string,
  value: unknown,
  isFlowSequence = false,
  declaredTypes: unknown = {},
): PropertyEditKind {
  return resolvePropertyType(key, value, isFlowSequence, getPropertyPresets(), declaredTypes).kind;
}

export function createPropertyTypeChevron(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'm4 6 4 4 4-4');
  svg.append(path);
  return svg;
}

export function createPropertyCheckIcon(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  svg.classList.add('frontmatter-property__edit-option-check');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'm5 12 4 4L19 6');
  svg.append(path);
  return svg;
}

export function createOptionChip(label: string, nestedLabel = false): HTMLSpanElement {
  const chip = createElement(
    'span',
    `frontmatter-property__option-chip multidimensional-table__option-chip min-w-0 max-w-full${nestedLabel ? '' : ' truncate'}`,
  );
  chip.style.setProperty('--multidimensional-table-option-hue', String(stableTextHue(label)));
  chip.title = label;
  if (nestedLabel) {
    chip.append(createElement('span', 'min-w-0 truncate', label));
  } else {
    chip.textContent = label;
  }
  return chip;
}

export function getPropertyEditValue(value: unknown, propertyKey?: string): string {
  if (value === null || value === undefined) return '';
  if (
    propertyKey === 'flowix_plugin'
    && typeof value === 'object'
    && !Array.isArray(value)
  ) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return value.map(String).join(', ');
  }
  return toFrontmatterPropertyInput(value);
}

export function resizePropertyEditInput(input: HTMLTextAreaElement) {
  input.style.height = 'auto';
  input.style.height = `${Math.min(input.scrollHeight, 240)}px`;
}

export function InlineDateValueInput({
  initialValue,
  onChange,
}: {
  initialValue: string;
  onChange: (value: string) => void;
}) {
  const [value, setValue] = useState(initialValue);
  return createReactElement(DateValueInput, {
    value,
    onChange: (nextValue: string) => {
      setValue(nextValue);
      onChange(nextValue);
    },
  });
}
