'use client';

/**
 * 应用菜单「检查更新」的接收端。
 *
 * 菜单只发意图 (见 `features/shortcuts/app-update-command.ts`), 这里把它接到
 * 更新 store 上。挂在主布局里, 而不是 AppMenuBridge: 菜单桥只负责结构和点击
 * 转发, 更新逻辑属于 shell。
 */

import { useEffect } from 'react';

import { isTauriDesktopRuntime } from '@platform/tauri/runtime';
import { APP_UPDATE_CHECK_EVENT } from '@features/shortcuts/public/app-update-command-api';

import { runManualUpdateCheck } from '../public/app-update-api';

export function useAppUpdateCommand(): void {
  useEffect(() => {
    if (!isTauriDesktopRuntime()) return;
    const onCheckUpdates = () => {
      void runManualUpdateCheck();
    };
    window.addEventListener(APP_UPDATE_CHECK_EVENT, onCheckUpdates);
    return () => window.removeEventListener(APP_UPDATE_CHECK_EVENT, onCheckUpdates);
  }, []);
}
