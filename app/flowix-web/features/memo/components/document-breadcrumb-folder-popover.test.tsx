import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ResourceFolderIcon } from '@features/content/public/resource-icon-api';
import {
  DocumentBreadcrumbCollapsedPopover,
  DocumentBreadcrumbFolderPopover,
} from './document-breadcrumb-folder-popover';

// 弹层定位/收起交给 Popover 组件，这里只验证「树上挂的是哪个图标、标题行怎么组合、
// 选中后怎么回传」。树头按真实组件的结构渲染：返回按钮 + 文件夹名。
vi.mock('@shared/ui/popover', () => ({
  Popover: ({ children, onOpenChange }: { children: React.ReactNode; onOpenChange?: (open: boolean) => void }) => (
    <div>
      <button data-testid="open" onClick={() => onOpenChange?.(true)} />
      {children}
    </div>
  ),
  PopoverTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PopoverContent: ({ children, onMouseEnter, onMouseLeave }: {
    children: React.ReactNode;
    onMouseEnter?: React.MouseEventHandler;
    onMouseLeave?: React.MouseEventHandler;
  }) => (
    <div data-testid="content" onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave}>{children}</div>
  ),
}));
vi.mock('./use-folder-tree', () => ({ useFolderTree: () => ({}) }));
vi.mock('./folder-file-tree', () => ({
  FolderFileTree: (props: {
    folderPath: string;
    folderName: string;
    folderIcon?: unknown;
    showRowMenu?: boolean;
    compactHeader?: boolean;
    headerLeading?: React.ReactNode;
    onFileSelect?: (path: string) => void;
  }) => (
    <div
      data-testid="tree"
      data-folder-path={props.folderPath}
      data-has-sidebar-folder-icon={props.folderIcon === ResourceFolderIcon ? 'yes' : 'no'}
      data-row-menu={props.showRowMenu === false ? 'off' : 'on'}
      data-compact-header={props.compactHeader ? 'yes' : 'no'}
    >
      <div data-testid="tree-header">
        {props.headerLeading}
        <span data-testid="tree-title">{props.folderName}</span>
      </div>
      <button
        type="button"
        data-testid="tree-file"
        onClick={() => props.onFileSelect?.(`${props.folderPath}/picked.md`)}
      />
    </div>
  ),
}));

let root: Root;
let node: HTMLDivElement;
beforeEach(() => { node = document.createElement('div'); document.body.append(node); root = createRoot(node); });
afterEach(async () => { await act(async () => root.unmount()); node.remove(); vi.clearAllMocks(); });

it('renders folders with the access-space sidebar icon and hands the pick back once', async () => {
  const onFileSelect = vi.fn();
  await act(async () => root.render(
    <DocumentBreadcrumbFolderPopover folderPath="/repo/docs" folderName="docs" onFileSelect={onFileSelect}>
      <button type="button">docs</button>
    </DocumentBreadcrumbFolderPopover>,
  ));

  // 未展开不挂树，避免无谓的目录 IPC。
  expect(node.querySelector('[data-testid="tree"]')).toBeNull();

  await act(async () => node.querySelector<HTMLButtonElement>('[data-testid="open"]')!.click());
  const tree = node.querySelector<HTMLElement>('[data-testid="tree"]')!;
  expect(tree.dataset.hasSidebarFolderIcon).toBe('yes');
  // 下拉窗里只要切换目标，行尾「…」菜单不出现。
  expect(tree.dataset.rowMenu).toBe('off');
  // 标题走历史记录那种小字、次要色的紧凑样式。
  expect(tree.dataset.compactHeader).toBe('yes');
  // 面包屑段自己开出来的树没有「返回」，标题行只放文件夹名。
  expect(node.querySelector('[data-testid="tree-header"] button')).toBeNull();

  await act(async () => node.querySelector<HTMLButtonElement>('[data-testid="tree-file"]')!.click());
  expect(onFileSelect).toHaveBeenCalledExactlyOnceWith('/repo/docs/picked.md');
});

it('lists the folded folders behind the marker and walks into the chosen one', async () => {
  const onFileSelect = vi.fn();
  await act(async () => root.render(
    <DocumentBreadcrumbCollapsedPopover
      items={[{ label: 'a', path: '/repo/a' }, { label: 'b', path: '/repo/a/b' }]}
      onFileSelect={onFileSelect}
    >
      <button type="button">···</button>
    </DocumentBreadcrumbCollapsedPopover>,
  ));

  // 收起/未选层时不挂树，避免无谓的目录 IPC。
  expect(node.querySelector('[data-testid="tree"]')).toBeNull();

  await act(async () => node.querySelector<HTMLButtonElement>('[data-testid="open"]')!.click());
  // 第一步只列被折叠的文件夹，不直接摊开整棵树。
  expect(node.querySelector('[title="/repo/a"]')!.textContent).toContain('a');
  expect(node.querySelector('[title="/repo/a/b"]')!.textContent).toContain('b');
  expect(node.querySelector('[data-testid="tree"]')).toBeNull();

  await act(async () => node.querySelector<HTMLButtonElement>('[title="/repo/a/b"]')!.click());
  // 第二步换成这一层的树。返回按钮并进树自己的标题行，文件夹名只出现一次。
  expect(node.querySelector<HTMLElement>('[data-testid="tree"]')!.dataset.folderPath).toBe('/repo/a/b');
  expect(node.querySelectorAll('[data-testid="tree-title"]')).toHaveLength(1);
  expect(node.querySelector('[data-testid="tree-title"]')!.textContent).toBe('b');

  // 点标题行里的返回，退回文件夹列表（树卸载）。
  await act(async () => node.querySelector<HTMLButtonElement>('[data-testid="tree-header"] button')!.click());
  expect(node.querySelector('[data-testid="tree"]')).toBeNull();
  expect(node.querySelector('[title="/repo/a"]')).not.toBeNull();

  // 再进一层并选文件，仍然只回传一次。
  await act(async () => node.querySelector<HTMLButtonElement>('[title="/repo/a/b"]')!.click());
  await act(async () => node.querySelector<HTMLButtonElement>('[data-testid="tree-file"]')!.click());
  expect(onFileSelect).toHaveBeenCalledExactlyOnceWith('/repo/a/b/picked.md');
});

it('opens the folder tree on hover and keeps it open while the pointer moves into the popover', async () => {
  vi.useFakeTimers();
  try {
    await act(async () => root.render(
      <DocumentBreadcrumbFolderPopover folderPath="/repo/docs" folderName="docs" onFileSelect={vi.fn()}>
        <button type="button">docs</button>
      </DocumentBreadcrumbFolderPopover>,
    ));
    const trigger = node.querySelector<HTMLButtonElement>('button:not([data-testid])')!;
    expect(node.querySelector('[data-testid="tree"]')).toBeNull();

    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      vi.advanceTimersByTime(250);
    });
    expect(node.querySelector('[data-testid="tree"]')).not.toBeNull();

    // 鼠标从触发器移向浮层：触发器的 mouseleave 排了收起，浮层的 mouseenter 必须取消掉。
    const content = node.querySelector<HTMLElement>('[data-testid="content"]')!;
    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
      content.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      vi.advanceTimersByTime(500);
    });
    expect(node.querySelector('[data-testid="tree"]')).not.toBeNull();

    // 真正离开浮层后才收起。
    await act(async () => {
      content.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
      vi.advanceTimersByTime(250);
    });
    expect(node.querySelector('[data-testid="tree"]')).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('lists the folded folders on hover and hides them after the pointer leaves', async () => {
  vi.useFakeTimers();
  try {
    await act(async () => root.render(
      <DocumentBreadcrumbCollapsedPopover items={[{ label: 'a', path: '/repo/a' }]} onFileSelect={vi.fn()}>
        <button type="button">···</button>
      </DocumentBreadcrumbCollapsedPopover>,
    ));
    const trigger = node.querySelector<HTMLButtonElement>('button:not([data-testid])')!;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');

    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      vi.advanceTimersByTime(250);
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(node.querySelector('[title="/repo/a"]')).not.toBeNull();

    await act(async () => {
      trigger.dispatchEvent(new MouseEvent('mouseout', { bubbles: true }));
      vi.advanceTimersByTime(250);
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  } finally {
    vi.useRealTimers();
  }
});
