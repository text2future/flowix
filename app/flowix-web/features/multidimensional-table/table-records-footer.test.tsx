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
