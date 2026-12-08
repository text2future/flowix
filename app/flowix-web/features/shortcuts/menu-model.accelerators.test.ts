/**
 * 加速键词法守卫。
 *
 * Rust 侧一个非法的加速键字符串会让 `build_menu` 整体返回 Err，于是这次
 * `sync_app_menu` 什么都不换 —— 表现是「菜单停在上一个版本（首次则是 Rust
 * 的 fallback 菜单）」，而不是那一项少个快捷键，排查时很难联想到是某个 chord
 * 拼错。所以这里把 muda (Tauri 底层) 接受的词法钉死在测试里: 任何新增菜单项
 * 一旦用到不认识的修饰键或键名, 先在这里失败。
 */
import { describe, expect, it } from 'vitest';

import '@/features/shortcuts/actions';
import type { AppMenuNode } from '@platform/tauri/client';

import { buildAppMenuModel } from './menu-model';

// muda 的 parse_modifier 只认这四个 (CommandOrControl 是它的别名写法)。
const MODIFIERS = new Set(['CmdOrCtrl', 'Control', 'Alt', 'Shift']);
const NAMED_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Escape',
  'Enter',
  'Space',
  'Backspace',
  'Delete',
  'Tab',
]);
const PUNCTUATION_KEYS = new Set([',', '[', ']', '/', '.', '-', '=', ';', "'", '`']);

function collect(nodeList: AppMenuNode[]): AppMenuNode[] {
  return nodeList.flatMap((node) =>
    node.kind === 'submenu' ? [node, ...collect(node.children)] : [node],
  );
}

describe('menu accelerators', () => {
  const model = buildAppMenuModel({
    language: 'zh-CN',
    overrides: {},
    sidebarVisible: true,
    propertiesVisible: false,
  });
  const accelerators = collect(model.items).flatMap((node) =>
    'accelerator' in node && node.accelerator ? [node.accelerator] : [],
  );

  it('emits at least the native editing chords', () => {
    expect(accelerators).toContain('CmdOrCtrl+Z');
    expect(accelerators).toContain('CmdOrCtrl+A');
  });

  it('only uses tokens muda can parse', () => {
    expect(accelerators.length).toBeGreaterThan(0);
    for (const accelerator of accelerators) {
      const parts = accelerator.split('+');
      const key = parts.pop() ?? '';
      for (const modifier of parts) {
        expect(MODIFIERS.has(modifier), `${accelerator}: unknown modifier ${modifier}`).toBe(true);
      }
      const keyIsValid =
        /^[A-Z0-9]$/.test(key) || PUNCTUATION_KEYS.has(key) || NAMED_KEYS.has(key);
      expect(keyIsValid, `${accelerator}: unknown key ${key}`).toBe(true);
    }
  });

  it('never registers the same chord twice', () => {
    // AppKit 只把 ⌘W / ⌘B 这类 chord 交给靠前的那条 NSMenuItem，第二条永远
    // 收不到 —— 用户看到两条一模一样的快捷键，其中一条是死的。
    const duplicates = accelerators.filter((item, index) => accelerators.indexOf(item) !== index);
    expect(duplicates, `duplicate accelerators: ${duplicates.join(', ')}`).toEqual([]);
  });
});

/**
 * 格式菜单的可见内容守卫。
 *
 * menu-model 对「动作没注册」的处理是静默丢弃 —— 优点是不会留死项，代价是
 * 一个拼错的 actionId 表现为「菜单里少一项」，没人会注意到。这里把顺序和
 * 成员钉死，删/漏/改名都会红。
 */
describe('format menu', () => {
  const model = buildAppMenuModel({
    language: 'zh-CN',
    overrides: {},
    sidebarVisible: true,
    propertiesVisible: false,
  });
  const format = model.items.find(
    (node) => node.kind === 'submenu' && node.label === '格式',
  );

  it('lists marks, blocks and inserts in that order', () => {
    const actions = (format?.kind === 'submenu' ? format.children : []).flatMap((node) =>
      node.kind === 'item' || node.kind === 'check' ? [node.action] : [],
    );
    expect(actions).toEqual([
      'editor.toggleBold',
      'editor.toggleItalic',
      'editor.toggleUnderline',
      'editor.setParagraph',
      'editor.setHeading1',
      'editor.setHeading2',
      'editor.setHeading3',
      'editor.setHeading4',
      'editor.toggleOrderedList',
      'editor.toggleBulletList',
      'editor.toggleTaskList',
      'editor.toggleBlockquote',
      'editor.toggleCodeBlock',
      'editor.insertTable',
      'editor.insertImage',
    ]);
  });

  it('keeps the standard mac chords for the three marks', () => {
    const byAction = new Map(
      (format?.kind === 'submenu' ? format.children : []).flatMap((node) =>
        (node.kind === 'item' || node.kind === 'check') && 'accelerator' in node
          ? [[node.action, node.accelerator] as const]
          : [],
      ),
    );
    expect(byAction.get('editor.toggleBold')).toBe('CmdOrCtrl+B');
    expect(byAction.get('editor.toggleItalic')).toBe('CmdOrCtrl+I');
    expect(byAction.get('editor.toggleUnderline')).toBe('CmdOrCtrl+U');
  });
});
