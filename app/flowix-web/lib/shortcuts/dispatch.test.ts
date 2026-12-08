import { describe, expect, it } from 'vitest';

import { defineAction } from './registry';
import { dispatchAction } from './dispatch';

describe('dispatchAction', () => {
  defineAction({
    id: 'test.dispatch.ok',
    titleKey: 'preferences.shortcuts.action.editor.undo.title',
    group: 'test',
    scope: 'window',
    defaultBinding: {},
    run: () => undefined,
  });
  defineAction({
    id: 'test.dispatch.reject',
    titleKey: 'preferences.shortcuts.action.editor.undo.title',
    group: 'test',
    scope: 'window',
    defaultBinding: {},
    run: () => false,
  });
  defineAction({
    id: 'test.dispatch.throw',
    titleKey: 'preferences.shortcuts.action.editor.undo.title',
    group: 'test',
    scope: 'window',
    defaultBinding: {},
    run: () => {
      throw new Error('boom');
    },
  });

  it('runs a registered action', () => {
    expect(dispatchAction('test.dispatch.ok')).toBe(true);
  });

  it('reports a rejected or missing action instead of throwing', () => {
    // 菜单项本身无法得知「当前没有可执行的实例」, 只能靠 run 的返回值;
    // 两种情况都必须安静地返回 false, 不能把异常抛回事件回调。
    expect(dispatchAction('test.dispatch.reject')).toBe(false);
    expect(dispatchAction('test.dispatch.throw')).toBe(false);
    expect(dispatchAction('test.dispatch.missing')).toBe(false);
  });
});
