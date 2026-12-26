/**
 * 文件菜单结构守卫 (附带格式菜单的可用性)。
 *
 * 这一组断言盯的是「菜单里到底有没有这些入口、顺序对不对、加速键是不是系统
 * 惯例」——用户报告的问题正是文件菜单缺项。实现侧的连通性 (打开 / 导入 /
 * 导出 / 打印分别落到哪个 feature) 由各自的 hook 测试覆盖。
 *
 * 平台被钉成 macOS: 共享只在 macOS 出现 (它调的是系统共享面板)。
 */
import { describe, expect, it } from 'vitest';

// getPlatform 是懒求值 + 进程内缓存, 而 jsdom 的 UA 不含 mac —— 在第一次
// buildAppMenuModel 之前改掉它, 平台就稳定是 mac。
Object.defineProperty(navigator, 'userAgent', {
  value: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
  configurable: true,
});

import '@/features/shortcuts/actions';
import type { AppMenuNode } from '@platform/tauri/client';

import { buildAppMenuModel } from './menu-model';

const model = buildAppMenuModel({
  language: 'zh-CN',
  overrides: {},
  sidebarVisible: true,
  propertiesVisible: false,
});

type SubmenuNode = Extract<AppMenuNode, { kind: 'submenu' }>;

function searchSubmenu(nodes: AppMenuNode[], label: string): SubmenuNode | undefined {
  for (const node of nodes) {
    if (node.kind !== 'submenu') continue;
    if (node.label === label) return node;
    const nested = searchSubmenu(node.children, label);
    if (nested) return nested;
  }
  return undefined;
}

function findSubmenu(nodes: AppMenuNode[], label: string): SubmenuNode {
  const node = searchSubmenu(nodes, label);
  if (!node) throw new Error(`missing submenu: ${label}`);
  return node;
}

/** 子菜单 / 顶层里的可见文案, 用来断言顺序。 */
function labelsOf(nodes: AppMenuNode[]): string[] {
  return nodes.flatMap((node) => {
    const label = node.kind === 'submenu' ? node.label : 'label' in node ? node.label : undefined;
    return label ? [label] : [];
  });
}

/** 缺省 (不带 enabled 字段) 就是可点, 与 Rust 侧的 serde 默认值一致。 */
function enabledOf(node: AppMenuNode): boolean {
  return 'enabled' in node ? node.enabled !== false : true;
}

describe('文件菜单', () => {
  const fileMenu = findSubmenu(model.items, '文件');

  it('按 macOS 习惯排布 打开 / 共享 / 导入 / 导出 / 打印', () => {
    const labels = labelsOf(fileMenu.children);
    const positions = ['打开…', '共享', '导入', '导出', '打印…'].map((label) => labels.indexOf(label));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((left, right) => left - right));
  });

  /** 新建笔记与新建笔记本是两类操作 (一个写内容, 一个搭结构), 分组要看得到。 */
  it('用分隔线把 新建笔记 和 新建笔记本 分开', () => {
    const kinds = fileMenu.children.map((node) => (node.kind === 'separator' ? '—' : 'label' in node ? node.label : node.kind));
    expect(kinds.slice(0, 4)).toEqual(['新建笔记', '—', '新建笔记本', '切换笔记本']);
  });

  /** 拿不到渠道时「共享」退回普通入口: picker 会自己弹面板, 不能是空子菜单。 */
  it('没有共享渠道时, 共享是普通菜单项', () => {
    const share = fileMenu.children.find((node) => 'label' in node && node.label === '共享');
    expect(share).toMatchObject({ kind: 'item', action: 'file.share' });
  });

  it('有共享渠道时, 共享展开成二级菜单, 每项带 file.share: 前缀', () => {
    const withServices = buildAppMenuModel({
      language: 'zh-CN',
      overrides: {},
      sidebarVisible: true,
      propertiesVisible: false,
      shareServices: [
        { key: 'airdrop', label: '隔空投送' },
        { key: 'com.apple.mail', label: '邮件' },
      ],
    });
    const share = findSubmenu(findSubmenu(withServices.items, '文件').children, '共享');
    expect(share.children.map((node) => ('action' in node ? node.action : node.kind))).toEqual([
      'file.share:airdrop',
      'file.share:com.apple.mail',
    ]);
    // 渠道是运行时问来的, 不该凭空带加速键。
    for (const child of share.children) {
      expect('accelerator' in child ? child.accelerator : undefined).toBeUndefined();
    }
    // 图标名指向系统给这个渠道画的那一张 (Rust 侧按 key 取缓存)。
    expect(share.children.map((node) => ('icon' in node ? node.icon : undefined))).toEqual([
      'share:airdrop',
      'share:com.apple.mail',
    ]);
  });

  it('打开 / 打印 走系统惯例的 ⌘O / ⌘P', () => {
    const byLabel = new Map(
      fileMenu.children.flatMap((node) => ('label' in node ? [[node.label, node] as const] : [])),
    );
    expect(byLabel.get('打开…')).toMatchObject({ action: 'file.open', accelerator: 'CmdOrCtrl+O' });
    expect(byLabel.get('打印…')).toMatchObject({ action: 'file.print', accelerator: 'CmdOrCtrl+P' });
  });

  it('导入收成一个子菜单, 目标是文件与文件夹', () => {
    const importMenu = findSubmenu(fileMenu.children, '导入');
    expect(importMenu.children.map((node) => 'action' in node ? node.action : node.kind)).toEqual([
      'file.import.files',
      'file.import.folder',
    ]);
  });

  it('导出收成一个子菜单, 三个格式各自独立注册', () => {
    const exportMenu = findSubmenu(fileMenu.children, '导出');
    expect(exportMenu.children.map((node) => 'action' in node ? node.action : node.kind)).toEqual([
      'file.export.markdown',
      'file.export.word',
      'file.export.pdf',
    ]);
    // 导出是菜单命令, 不该凭空抢一个全局组合键。
    for (const child of exportMenu.children) {
      const accelerator = 'accelerator' in child ? child.accelerator : undefined;
      expect(accelerator).toBeUndefined();
    }
  });

  /**
   * 导出是对「当前文档」做事: 没有文档时三项一起灰掉, 而不是点下去才弹
   * 「没有可导出的文档」。导入反过来 —— 它就是把文件拿进来, 任何时候都该能点。
   */
  it('没有文档时导出灰掉, 导入仍然可用', () => {
    const empty = buildAppMenuModel({
      language: 'zh-CN',
      overrides: {},
      sidebarVisible: true,
      propertiesVisible: false,
      hasDocument: false,
    });
    const emptyFileMenu = findSubmenu(empty.items, '文件');

    const exportMenu = findSubmenu(emptyFileMenu.children, '导出');
    expect(exportMenu.children.filter((node) => node.kind === 'item')).toHaveLength(3);
    for (const child of exportMenu.children) {
      expect(enabledOf(child)).toBe(false);
    }

    const importMenu = findSubmenu(emptyFileMenu.children, '导入');
    for (const child of importMenu.children) {
      expect(enabledOf(child)).toBe(true);
    }
  });
});

describe('格式菜单', () => {
  const formatMenu = findSubmenu(model.items, '格式');

  const enabledOf = (node: AppMenuNode): boolean =>
    'enabled' in node ? node.enabled !== false : true;

  it('有文档时每一项都可点', () => {
    for (const child of formatMenu.children) {
      expect(enabledOf(child)).toBe(true);
    }
  });

  /**
   * 没有文档 = 编辑器不存在, 格式动作无处作用。整组灰掉 (而不是把子菜单也禁用):
   * 用户还能看到「这里有哪些格式」, 只是点不了。
   */
  it('没有文档时动作项全部 disabled, 分组结构保持原样', () => {
    const empty = buildAppMenuModel({
      language: 'zh-CN',
      overrides: {},
      sidebarVisible: true,
      propertiesVisible: false,
      hasDocument: false,
    });
    const menu = findSubmenu(empty.items, '格式');
    const actions = menu.children.filter((node) => node.kind === 'item');
    expect(actions.length).toBeGreaterThan(0);
    for (const node of actions) {
      expect(node).toMatchObject({ enabled: false });
    }
    // 灰掉的是动作, 不是菜单结构: 分隔线照旧把四个分组分开。
    expect(menu.children.filter((node) => node.kind === 'separator')).toHaveLength(4);
  });
});

describe('编辑菜单', () => {
  const editMenu = findSubmenu(model.items, '编辑');
  const noDocument = buildAppMenuModel({
    language: 'zh-CN',
    overrides: {},
    sidebarVisible: true,
    propertiesVisible: false,
    hasDocument: false,
  });
  const emptyEditMenu = findSubmenu(noDocument.items, '编辑');

  it('撤销 / 重做 / 查找 没有文档时灰掉', () => {
    const editorOnly = emptyEditMenu.children.filter(
      (node) => 'command' in node ? node.command === 'undo' || node.command === 'redo' : 'action' in node && node.action === 'editor.find',
    );
    expect(editorOnly).toHaveLength(3);
    for (const node of editorOnly) {
      expect(enabledOf(node)).toBe(false);
    }
  });

  it('enables Find with an active secondary document and an empty main column', () => {
    const model = buildAppMenuModel({
      language: 'zh-CN', overrides: {}, sidebarVisible: true, propertiesVisible: false,
      hasDocument: false, canFind: true,
    });
    const edit = findSubmenu(model.items, '编辑');
    const find = edit.children.find(node => 'action' in node && node.action === 'editor.find')!;
    const undo = edit.children.find(node => 'command' in node && node.command === 'undo')!;
    expect(enabledOf(find)).not.toBe(false);
    expect(enabledOf(undo)).toBe(false);
  });

  /**
   * 剪贴板与全选走 Cocoa responder chain, 在任何聚焦的输入框 (搜索框、标题、
   * 设置窗) 里都成立 —— 不能跟着文档一起灰掉, 否则会连这些都按不动。
   */
  it('剪切 / 复制 / 粘贴 / 全选 始终可用', () => {
    const clipboard = emptyEditMenu.children.filter(
      (node) => 'command' in node && ['cut', 'copy', 'paste', 'selectAll'].includes(node.command),
    );
    expect(clipboard).toHaveLength(4);
    for (const node of clipboard) {
      expect(enabledOf(node)).toBe(true);
    }
  });

  it('有文档时撤销 / 重做 可点', () => {
    const undoRedo = editMenu.children.filter(
      (node) => 'command' in node && (node.command === 'undo' || node.command === 'redo'),
    );
    for (const node of undoRedo) {
      expect(enabledOf(node)).toBe(true);
    }
  });
});

describe('应用菜单 (产品名)', () => {
  const appMenu = findSubmenu(model.items, 'Flowix');

  /**
   * macOS 惯例: 关于 → 检查更新 → (分隔) → 设置… → 服务 …
   * 「设置」在 macOS 13+ 系统菜单里叫「偏好设置」, 中文用后者 (用户可见文案)。
   */
  it('关于之后是 检查更新, 再分隔, 然后 偏好设置', () => {
    const kinds = appMenu.children.map((node) => {
      if (node.kind === 'separator') return '—';
      if ('action' in node) return node.action;
      return node.kind === 'predefined' ? node.name : node.kind;
    });
    expect(kinds.slice(0, 4)).toEqual(['about', 'app.update.check', '—', 'menu.open']);
  });

  it('「设置」的菜单文案是 偏好设置', () => {
    const settings = appMenu.children.find((node) => 'action' in node && node.action === 'menu.open');
    expect(settings).toMatchObject({ label: '偏好设置…' });
  });

  /** 图标名交给 Rust 侧解析成 SF Symbol; 缺符号时那边会退回纯文字。 */
  it('关于 / 检查更新 / 偏好设置 各带一个 SF Symbol', () => {
    const icons = appMenu.children.map((node) => ('icon' in node ? node.icon : undefined));
    expect(icons.slice(0, 4)).toEqual(['info.circle', 'arrow.triangle.2.circlepath', undefined, 'gearshape']);
  });
});
