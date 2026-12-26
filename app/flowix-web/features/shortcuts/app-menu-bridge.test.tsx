import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppMenuBridge } from './app-menu-bridge';
import { setDocumentPresent } from './document-presence-store';
import { pushHandler } from '@/lib/shortcuts/handler-registry';
import type { AppMenuModel } from '@platform/tauri/client';

const mocks = vi.hoisted(() => ({
  syncAppMenu: vi.fn(),
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
  dispatchAction: vi.fn(),
  listeners: new Map<string, (payload: unknown) => void>(),
  /** 模拟「en-US 消息表还在动态 import」这段窗口期。 */
  languageReady: { value: false },
}));

vi.mock('@platform/tauri/client', () => ({
  windows: { syncAppMenu: mocks.syncAppMenu },
}));
vi.mock('@platform/tauri/runtime', () => ({
  isTauriDesktopRuntime: () => true,
}));
vi.mock('@platform/tauri/event-bus', () => ({
  subscribe: mocks.subscribe,
}));
vi.mock('@/lib/shortcuts', async () => ({
  dispatchAction: mocks.dispatchAction,
  useHasShortcutHandler: (await import('@/lib/shortcuts/handler-registry')).useHasShortcutHandler,
  useShortcutsContext: () => null,
  getAction: (id: string) => id === 'editor.find' ? { id, titleKey: 'menu.edit.find' } : undefined,
  getPlatform: () => 'mac',
  resolveBinding: () => ({ chord: null, chordString: null, isDefault: true }),
}));
vi.mock('@/lib/i18n', () => ({
  useI18n: () => ({ language: 'en-US' }),
  // 表没就绪时 translate 会回退 zh-CN —— 这里用前缀把两种情况钉开。
  isLanguageLoaded: () => mocks.languageReady.value,
  translate: (_language: string, key: string) =>
    `${mocks.languageReady.value ? 'en' : 'zh'}:${key}`,
}));
vi.mock('@/lib/store/settings-store', () => ({
  useSettingsStore: (selector: (state: { memoListVisible: boolean; propertiesVisible: boolean }) => unknown) =>
    selector({ memoListVisible: true, propertiesVisible: false }),
}));

/** 取某个子菜单的 label, 用来确认这一份模型是哪种语言合成的。 */
function fileMenuLabel(model: unknown): string | undefined {
  const items = (model as { items: { kind: string; label?: string }[] }).items;
  return items.find((node) => node.kind === 'submenu' && node.label?.endsWith('menu.file'))?.label;
}

describe('AppMenuBridge', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    // store 是模块级单例: 上一个用例把它关掉后, 下一个用例的挂载必须回到默认态。
    setDocumentPresent(true);
    mocks.syncAppMenu.mockReset().mockResolvedValue(undefined);
    mocks.dispatchAction.mockReset();
    mocks.unsubscribe.mockReset();
    mocks.languageReady.value = false;
    mocks.listeners.clear();
    mocks.subscribe
      .mockReset()
      .mockImplementation((event: string, listener: (payload: unknown) => void) => {
        mocks.listeners.set(event, listener);
        return mocks.unsubscribe;
      });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => root.render(<AppMenuBridge />));
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('pushes a menu model on mount', () => {
    expect(mocks.syncAppMenu).toHaveBeenCalledTimes(1);
    expect(fileMenuLabel(mocks.syncAppMenu.mock.calls[0][0])).toBe('zh:menu.file');
  });

  /**
   * en-US 的消息表是动态 import 的。第一帧 language 已经是 'en-US' 但表还没到,
   * translate 回退 zh-CN; 表加载完只会让 context 换一个新的 value, language 本身
   * 不变。若 effect 只依赖 language, 菜单会永远停在中文 —— 这里守住那个依赖。
   */
  it('rebuilds once the lazily loaded message table is ready', async () => {
    mocks.languageReady.value = true;
    await act(async () => root.render(<AppMenuBridge />));

    expect(mocks.syncAppMenu).toHaveBeenCalledTimes(2);
    expect(fileMenuLabel(mocks.syncAppMenu.mock.calls[1][0])).toBe('en:menu.file');
  });

  /**
   * 文档开关是格式菜单可用性的来源: 关掉文档 (或打开另一篇) 必须重推一份模型,
   * 否则菜单栏会停在旧的灰/亮状态。format 项怎么变由 menu-model 的测试守着。
   */
  it('rebuilds when the document presence flips', async () => {
    expect(mocks.syncAppMenu).toHaveBeenCalledTimes(1);

    await act(async () => setDocumentPresent(false));
    expect(mocks.syncAppMenu).toHaveBeenCalledTimes(2);

    await act(async () => setDocumentPresent(false));
    // 同值写入不制造新模型: 否则每次无关的状态刷新都会重建一次原生菜单。
    expect(mocks.syncAppMenu).toHaveBeenCalledTimes(2);
  });

  it('enables Find only while a handler is registered, independent of main document presence', async () => {
    const findEnabled = () => {
      const [model] = mocks.syncAppMenu.mock.lastCall as [AppMenuModel];
      const editMenu = model.items.find(item => item.kind === 'submenu' && item.label.endsWith('menu.edit'));
      const find = editMenu?.kind === 'submenu' && editMenu.children.find(
        item => item.kind === 'item' && item.action === 'editor.find',
      );
      expect(find).toBeTruthy();
      return find && find.kind === 'item' && find.enabled !== false;
    };

    expect(findEnabled()).toBe(false);
    await act(async () => setDocumentPresent(false));
    let unregister = () => {};
    try {
      await act(async () => { unregister = pushHandler('editor.find', () => true); });
      expect(findEnabled()).toBe(true);
    } finally {
      await act(async () => unregister());
    }
    expect(findEnabled()).toBe(false);
  });

  it('forwards menu selections to the shared action dispatcher', () => {
    act(() => mocks.listeners.get('flowix://menu-action')?.('memo.create'));

    expect(mocks.dispatchAction).toHaveBeenCalledWith('memo.create', 'menu');
  });

  it('ignores empty payloads instead of dispatching an unknown action', () => {
    act(() => mocks.listeners.get('flowix://menu-action')?.(''));

    expect(mocks.dispatchAction).not.toHaveBeenCalled();
  });

  /**
   * 共享渠道是运行时从系统问来的, 不在动作注册表里 —— 带 `file.share:` 前缀的
   * 菜单点击必须走命令通道, 否则 dispatchAction 只会找到一个不存在的动作。
   */
  it('routes share-service selections to the share command channel', () => {
    const received = vi.fn();
    window.addEventListener('flowix:share-service', received);

    act(() => mocks.listeners.get('flowix://menu-action')?.('file.share:com.apple.share.AirDrop'));

    expect(mocks.dispatchAction).not.toHaveBeenCalled();
    expect((received.mock.calls[0][0] as CustomEvent<{ serviceKey: string }>).detail).toEqual({
      serviceKey: 'com.apple.share.AirDrop',
    });
    window.removeEventListener('flowix:share-service', received);
  });
});
