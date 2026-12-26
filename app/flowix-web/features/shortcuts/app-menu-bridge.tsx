'use client';

import { useEffect, useRef } from 'react';

import { isLanguageLoaded, useI18n } from '@/lib/i18n';
import { createLogger } from '@/lib/logger';
import { dispatchAction, useHasShortcutHandler, useShortcutsContext, type ShortcutOverrides } from '@/lib/shortcuts';
import { useSettingsStore } from '@/lib/store/settings-store';
import { windows, type AppMenuModel } from '@platform/tauri/client';
import { subscribe } from '@platform/tauri/event-bus';
import { isTauriDesktopRuntime } from '@platform/tauri/runtime';

import { buildAppMenuModel } from './menu-model';
import { requestShareServiceCommand, SHARE_SERVICE_ACTION_PREFIX } from './file-menu-command';
import { useDocumentPresent } from './document-presence-store';
import { useShareServices } from './share-services-store';

const logger = createLogger('app-menu');

/** `app/native_menu.rs` 在菜单项被选中 (含加速键) 时发的事件。 */
const MENU_ACTION_EVENT = 'flowix://menu-action';
const EMPTY_OVERRIDES: ShortcutOverrides = {};

/**
 * 原生菜单的双向桥。
 *
 * 下行: 语言 / 用户改键 / 侧边栏与属性面板状态变化时, 把整份菜单模型推给
 * Rust 重建。整份重建而不是逐项打补丁, 是因为文案、加速键、勾选态三者本来就
 * 一起变, 而菜单项数量只有几十个。
 *
 * 上行: 菜单点击和菜单加速键都只发 actionId —— AppKit 在 responder chain
 * 之前就吃掉了加速键, WebView 收不到 keydown, 只能在菜单侧把「按了哪个动作」
 * 送回来, 由前端用同一份 action.run 执行。
 *
 * 只挂在主窗口: 菜单栏是应用级的 (设置窗也有), 但只有工作区窗口有这个事件的
 * 订阅者。设置窗中的工作区命令由 Rust 转回主窗口。查找跟随前台窗口。
 */
export function AppMenuBridge() {
  const { language } = useI18n();
  // en-US 的表是动态 import 的: 第一帧 language 已经是 'en-US', 但消息表还没
  // 落地, translate 会回退 zh-CN。只依赖 language 的话, 表加载完只会触发一次
  // 重渲染 (context 换了新 value), effect 却因依赖没变不会重跑 —— 菜单会一直
  // 停在中文, 直到用户碰巧改了别的开关。把「是否已就绪」也作为依赖。
  const languageLoaded = isLanguageLoaded(language);
  const overrides = useShortcutsContext()?.overrides ?? EMPTY_OVERRIDES;
  const sidebarVisible = useSettingsStore((state) => state.memoListVisible);
  const propertiesVisible = useSettingsStore((state) => state.propertiesVisible);
  // 共享二级菜单的内容随当前文档变化 (系统按文件问渠道), 由 shell 写入。
  const shareServices = useShareServices();
  // 没有文档时格式菜单整组灰掉 —— 同样由 shell (持有主栏路径) 报上来。
  const hasDocument = useDocumentPresent();
  const canFind = useHasShortcutHandler('editor.find');

  // overrides 是对象, 身份不稳定会让 effect 每次渲染都重建菜单;
  // 用序列化结果做依赖, 读值走 ref。
  const overridesRef = useRef(overrides);
  overridesRef.current = overrides;
  const overridesKey = JSON.stringify(overrides);

  useEffect(() => {
    if (!isTauriDesktopRuntime()) return;
    return subscribe<string>(MENU_ACTION_EVENT, (actionId) => {
      if (typeof actionId !== 'string' || !actionId) return;
      // 共享渠道是运行时从系统问来的, 不在动作注册表里: 前缀后面的就是渠道
      // key。走命令通道而不是 dispatchAction —— 同一个接收端 (shell 的
      // use-file-menu-commands) 才知道「要共享哪个文档」。
      if (actionId.startsWith(SHARE_SERVICE_ACTION_PREFIX)) {
        requestShareServiceCommand(actionId.slice(SHARE_SERVICE_ACTION_PREFIX.length));
        return;
      }
      dispatchAction(actionId, 'menu');
    });
  }, []);

  useEffect(() => {
    if (!isTauriDesktopRuntime()) return;
    const model: AppMenuModel = buildAppMenuModel({
      language,
      overrides: overridesRef.current,
      sidebarVisible,
      propertiesVisible,
      shareServices,
      hasDocument,
      canFind,
    });
    void windows.syncAppMenu(model).catch((error: unknown) => {
      logger.error('failed to sync native menu', { error: String(error) });
    });
  }, [language, languageLoaded, overridesKey, sidebarVisible, propertiesVisible, shareServices, hasDocument, canFind]);

  return null;
}
