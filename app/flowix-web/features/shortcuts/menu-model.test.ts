import { describe, expect, it } from 'vitest';

import { defineAction } from '@/lib/shortcuts';
import type { AppMenuNode } from '@platform/tauri/client';

import { buildAppMenuModel, toNativeAccelerator } from './menu-model';

function flatten(nodes: AppMenuNode[]): AppMenuNode[] {
  return nodes.flatMap((node) => (node.kind === 'submenu' ? [node, ...flatten(node.children)] : [node]));
}

function findActionItem(model: { items: AppMenuNode[] }, action: string): AppMenuNode | undefined {
  return flatten(model.items).find(
    (node) => (node.kind === 'item' || node.kind === 'check') && node.action === action,
  );
}

describe('toNativeAccelerator', () => {
  it('maps registry modifiers to the platform-agnostic accelerator spelling', () => {
    expect(toNativeAccelerator('Mod+K')).toBe('CmdOrCtrl+K');
    expect(toNativeAccelerator('Mod+Alt+8')).toBe('CmdOrCtrl+Alt+8');
    expect(toNativeAccelerator('Ctrl+A')).toBe('Control+A');
    expect(toNativeAccelerator('Alt+ArrowLeft')).toBe('Alt+ArrowLeft');
  });

  it('keeps punctuation keys that macOS key equivalents need', () => {
    expect(toNativeAccelerator('Mod+,')).toBe('CmdOrCtrl+,');
    expect(toNativeAccelerator('Mod+[')).toBe('CmdOrCtrl+[');
  });

  it('drops chords it cannot express instead of guessing', () => {
    expect(toNativeAccelerator('Hyper+K')).toBeUndefined();
    expect(toNativeAccelerator(null)).toBeUndefined();
    expect(toNativeAccelerator('')).toBeUndefined();
  });
});

describe('buildAppMenuModel', () => {
  defineAction({
    id: 'memo.create',
    titleKey: 'preferences.shortcuts.action.memo.create.title',
    group: 'memo',
    scope: 'window',
    defaultBinding: { mac: 'Mod+N', windows: 'Mod+N', linux: 'Mod+N' },
    run: () => undefined,
  });
  defineAction({
    id: 'panel.properties.toggle',
    titleKey: 'preferences.shortcuts.action.panel.properties.toggle.title',
    group: 'view',
    scope: 'window',
    defaultBinding: {},
    run: () => undefined,
  });

  const model = buildAppMenuModel({
    language: 'zh-CN',
    overrides: {},
    sidebarVisible: true,
    propertiesVisible: false,
  });

  it('wires registered actions with their registry accelerator', () => {
    expect(findActionItem(model, 'memo.create')).toMatchObject({
      kind: 'item',
      label: '新建笔记',
      accelerator: 'CmdOrCtrl+N',
    });
  });

  it('reflects toggle state as a checkmark', () => {
    const properties = findActionItem(model, 'panel.properties.toggle');
    expect(properties).toMatchObject({ kind: 'check', checked: false });
    // 没有默认绑定的动作不该凭空获得加速键。
    expect(properties && 'accelerator' in properties ? properties.accelerator : 'missing').toBeUndefined();
  });

  it('drops entries whose action is not registered', () => {
    expect(findActionItem(model, 'does.not.exist')).toBeUndefined();
  });

  it('keeps the native edit commands on custom items', () => {
    const undo = flatten(model.items).find(
      (node) => node.kind === 'nativeEdit' && node.command === 'undo',
    );
    expect(undo).toMatchObject({ kind: 'nativeEdit', label: '撤销', accelerator: 'CmdOrCtrl+Z' });
  });
});
