/**
 * 非键盘路径的动作分发 —— 原生菜单点击 / 菜单加速键 / 测试调用。
 *
 * 为什么需要它: macOS 上只要某个 chord 写进 NSMenuItem 的 keyEquivalent,
 * AppKit 就会在 responder chain 之前吃掉这个按键, WebView 收不到 keydown。
 * 菜单因此只能「发 actionId」, 由前端用和键盘完全相同的 action.run 执行,
 * 否则同一个命令会有两条各写一遍的实现, 并且用户改键后菜单仍旧按住旧键。
 *
 * 与 ShortcutsProvider 的区别: keydown 要先判 scope 栈与 `when` 再挑第一个
 * 命中的动作; 菜单点击本身就是一次明确的调用, 不需要选, 只需要尊重 run 的
 * 返回值 —— 返回 false 表示「当前没有可执行的实例」(动作没注册、handler 没
 * push、或实例的 isActive 为假, 例如编辑器没焦点), 此时菜单项静默无操作,
 * 与键盘路径的落空行为一致。
 */

import { getAction } from './registry';
import { getPlatform } from './platform';
import type { ActionSource, ActionDefinition } from './types';
import { createLogger } from '@/lib/logger';

const logger = createLogger('shortcuts');

/**
 * 执行一个已注册的动作。
 *
 * @returns 动作是否被处理; false 表示 id 未注册 / run 主动拒绝 / 抛错。
 */
export function dispatchAction(actionId: string, source: ActionSource = 'menu'): boolean {
  const action: ActionDefinition | undefined = getAction(actionId);
  if (!action) {
    logger.warn(`cannot dispatch unknown action "${actionId}"`);
    return false;
  }
  try {
    const result = action.run({ scope: action.scope, source, platform: getPlatform() });
    if (result instanceof Promise) {
      void result.catch((error: unknown) => {
        logger.error(`action "${actionId}" rejected`, { error: String(error) });
      });
      return true;
    }
    return result !== false;
  } catch (error) {
    logger.error(`action "${actionId}" threw`, { error: String(error) });
    return false;
  }
}
