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

it('offers an explicit manual loading mode and blocks switching during edits', () => {
  const toggle = vi.fn();
  const container = document.createElement('div');
  const root = createRoot(container);
  const render = (manualLoading: boolean, canSwitchLoadingMode: boolean) => <TableRecordsFooter
    showAdd={false} canAdd={false} onAdd={() => {}} hasMore={manualLoading} loadMoreCount={10}
    onLoadMore={() => {}} count={200} manualLoading={manualLoading}
    canSwitchLoadingMode={canSwitchLoadingMode} onSwitchLoadingMode={toggle} />;
  try {
    act(() => root.render(render(false, false)));
    expect(container.querySelector('button')?.disabled).toBe(true);
    act(() => container.querySelector('button')?.click());
    expect(toggle).not.toHaveBeenCalled();
    act(() => root.render(render(false, true)));
    const button = container.querySelector('button')!;
    expect(button.getAttribute('aria-pressed')).toBe('false');
    act(() => button.click());
    expect(toggle).toHaveBeenCalledOnce();
    act(() => root.render(render(true, true)));
    expect(container.textContent).toContain('加载更多 10 条');
    expect(container.querySelector('[aria-pressed]')?.getAttribute('aria-pressed')).toBe('true');
  } finally { act(() => root.unmount()); }
});
