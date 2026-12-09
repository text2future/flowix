import { useCallback, useEffect, useState, type RefObject } from 'react';

/** Retain interacted rows until focus and any portal-based editor have closed. */
export function useTableInteractionRetention(tableRef: RefObject<HTMLTableElement | null>, resetKey: string) {
  const [ids, setIds] = useState<string[]>([]);
  const retain = useCallback((id: string) => {
    setIds((current) => current.includes(id) ? current : [...current, id]);
  }, []);
  useEffect(() => { setIds([]); }, [resetKey]);
  useEffect(() => {
    if (!ids.length) return;
    let frame = 0;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Popovers live in portals; keep their originating row while any is open.
        if (tableRef.current?.querySelector('tr[data-table-record] [data-state="open"]')
          || document.querySelector('[data-flowix-surface="popover"], [data-state="open"][role="dialog"], [data-state="open"][role="menu"], [data-radix-popper-content-wrapper]')) return;
        const active = document.activeElement;
        const row = active instanceof Element ? active.closest<HTMLTableRowElement>('tr[data-table-record]') : null;
        const activeId = row && tableRef.current?.contains(row) ? row.dataset.tableRecord : undefined;
        setIds((current) => activeId && current.includes(activeId) ? [activeId] : []);
      });
    };
    document.addEventListener('pointerdown', check, true);
    document.addEventListener('focusin', check, true);
    window.addEventListener('flowix:multidimensional-table-scroll', check);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', check, true);
      document.removeEventListener('focusin', check, true);
      window.removeEventListener('flowix:multidimensional-table-scroll', check);
    };
  }, [ids, tableRef]);
  return { retainedIds: ids, retain };
}
