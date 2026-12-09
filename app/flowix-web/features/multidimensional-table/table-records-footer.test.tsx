import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TableRecordsFooter } from './table-records-footer';

it('shows actions in order and hides load more after all records are visible', () => {
  const add = vi.fn();
  const loadMore = vi.fn();
  const container = document.createElement('div');
  const root = createRoot(container);
  const render = (hasMore: boolean) => <TableRecordsFooter showAdd canAdd onAdd={add}
    hasMore={hasMore} loadMoreCount={20} onLoadMore={loadMore} count={25} />;
  try {
    act(() => root.render(render(true)));
    expect(container.textContent).toBe('新增笔记加载更多 20 条25 条');
    const buttons = container.querySelectorAll('button');
    act(() => { buttons[0].click(); buttons[1].click(); });
    expect(add).toHaveBeenCalledOnce();
    expect(loadMore).toHaveBeenCalledOnce();
    act(() => root.render(render(false)));
    expect(container.textContent).toBe('新增笔记25 条');
  } finally { act(() => root.unmount()); }
});

it('offers an accessible manual pagination fallback and a way back', () => {
  const toggle = vi.fn();
  const container = document.createElement('div');
  const root = createRoot(container);
  const render = (manualPagination: boolean) => <TableRecordsFooter showAdd={false} canAdd={false} onAdd={() => {}}
    hasMore={manualPagination} loadMoreCount={20} onLoadMore={() => {}} count={100}
    manualPagination={manualPagination} onTogglePagination={toggle} />;
  try {
    act(() => root.render(render(false)));
    const button = container.querySelector<HTMLButtonElement>('button')!;
    expect(button.getAttribute('aria-label')).toContain('手动分页');
    act(() => button.click());
    expect(toggle).toHaveBeenCalledOnce();
    act(() => root.render(render(true)));
    expect(container.textContent).toContain('加载更多 20 条');
    expect(container.querySelector('[aria-label="切换到虚拟滚动"]')).not.toBeNull();
  } finally { act(() => root.unmount()); }
});
