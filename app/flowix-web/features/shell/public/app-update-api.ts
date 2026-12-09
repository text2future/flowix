/**
 * 「检查更新」的非 React 入口。
 *
 * 应用菜单只能调普通函数, 而更新状态在 zustand store 里。这里只暴露一个
 * 函数, 不导出 store / 更新对话框 —— 保留窄入口, 免得把提示 UI 拖进首屏
 * 依赖图 (与 `document-navigation-api` 同一个理由)。
 *
 * 调用方是 `use-app-update-command` (订阅菜单发出的意图事件), 不是
 * `actions.ts` —— 后者在启动图里, 见 `features/shortcuts/app-update-command.ts`。
 */
import { translate } from '@/lib/i18n';
import { getCurrentAppLanguage } from '@features/preferences/public/runtime-api';
import { toast } from '@/lib/toast';
import { createLogger } from '@/lib/logger';

import { useAppUpdaterStore } from '../store/app-updater-store';

const logger = createLogger('app-update');

/**
 * 手动检查一次更新, 并把结果交给 toast。
 *
 * 自动检查在启动阶段跑, 失败是静默的; 这里用户是主动点的, 所以「已是最新」
 * 和「检查失败」都必须给回执, 否则菜单看起来什么也没发生。发现新版本时不弹
 * 对话框 —— 下载/安装留在偏好设置里, 那边有完整的状态与进度。
 */
export async function runManualUpdateCheck(): Promise<void> {
  const language = getCurrentAppLanguage();
  try {
    const update = await useAppUpdaterStore.getState().checkNow();
    if (update) {
      toast.success(translate(language, 'appUpdates.available', { version: update.version }));
      return;
    }
    toast.info(translate(language, 'menu.app.checkUpdates.upToDate'));
  } catch (error) {
    logger.warn('manual update check failed', { error: String(error) });
    toast.error(translate(language, 'menu.app.checkUpdates.failed'));
  }
}
