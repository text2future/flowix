import { Plus } from 'lucide-react';

export function TableRecordsFooter({ embeddedInEditor = false, showAdd, canAdd, onAdd, hasMore, loadMoreCount, onLoadMore, count, manualPagination = false, onTogglePagination }: {
  embeddedInEditor?: boolean;
  showAdd: boolean;
  canAdd: boolean;
  onAdd: () => void;
  hasMore: boolean;
  loadMoreCount: number;
  onLoadMore: () => void;
  count: number;
  manualPagination?: boolean;
  onTogglePagination?: () => void;
}) {
  return <footer className={`multidimensional-table__records-footer ${embeddedInEditor ? '' : 'multidimensional-table__records-footer--standalone'} flex w-full min-w-0 shrink-0 flex-wrap items-center justify-start gap-1 py-1.5 text-sm text-[var(--muted-foreground)]`} aria-label="记录操作与统计">
    {showAdd && <button type="button" disabled={!canAdd} onClick={onAdd}
      className="flex items-center gap-1 rounded px-2 py-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] disabled:opacity-40">
      <Plus className="h-4 w-4" aria-hidden="true" />新增笔记
    </button>}
    {hasMore && <button type="button" onClick={onLoadMore}
      className="flex items-center gap-1 rounded px-2 py-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] disabled:opacity-40">加载更多 {loadMoreCount} 条</button>}
    {onTogglePagination && <button type="button" onClick={onTogglePagination}
      className="flex items-center gap-1 rounded px-2 py-1 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
      aria-label={manualPagination ? '切换到虚拟滚动' : '切换到手动分页，方便键盘和读屏器浏览'}>{manualPagination ? '虚拟滚动' : '手动分页'}</button>}
    <span>{count} 条</span>
  </footer>;
}
