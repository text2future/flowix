import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AppMenuBridge } from './app-menu-bridge';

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
// menu-model 也会从这里取注册表 API: 全部给空实现, 菜单只剩 predefined 项,
// 断言只关心「什么时候推、用什么语言推」。
vi.mock('@/lib/shortcuts', () => ({
  dispatchAction: mocks.dispatchAction,
  useShortcutsContext: () => null,
  getAction: () => undefined,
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

  it('forwards menu selections to the shared action dispatcher', () => {
    act(() => mocks.listeners.get('flowix://menu-action')?.('memo.create'));

    expect(mocks.dispatchAction).toHaveBeenCalledWith('memo.create', 'menu');
  });

  it('ignores empty payloads instead of dispatching an unknown action', () => {
    act(() => mocks.listeners.get('flowix://menu-action')?.(''));

    expect(mocks.dispatchAction).not.toHaveBeenCalled();
  });
});
