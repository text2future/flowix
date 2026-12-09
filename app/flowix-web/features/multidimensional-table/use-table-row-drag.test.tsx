import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useTableRowDrag } from './use-table-row-drag';

it('uses the next logical row after the mounted window as the insertion anchor', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const reorder = vi.fn(async () => true);
  function Harness() {
    const tableRef = useRef<HTMLTableElement>(null);
    const scrollerRef = useRef<HTMLDivElement>(null);
    const drag = useTableRowDrag({ tableRef, scrollerRef, recordIds: ['a', 'b', 'c', 'd'], viewId: 'v', nextRecordId: null,
      disabled: false, sorted: false, confirmClearSort: () => true, onReorder: reorder });
    return <div ref={scrollerRef}><table ref={tableRef} onPointerDown={drag.onPointerDown}><tbody>{['a', 'b', 'c'].map((id) =>
      <tr key={id} data-table-reorderable-record={id}><td><button data-row-drag-handle>{id}</button></td></tr>)}</tbody></table></div>;
  }
  const pointer = (target: EventTarget, type: string, y: number) => {
    const event = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperties(event, { pointerId: { value: 1 }, button: { value: 0 }, clientX: { value: 20 }, clientY: { value: y } });
    target.dispatchEvent(event);
  };
  try {
    await act(async () => root.render(<Harness />));
    const scroller = container.firstElementChild!;
    scroller.getBoundingClientRect = () => ({ left: 0, right: 300, top: 0, bottom: 100, width: 300, height: 100 }) as DOMRect;
    const table = container.querySelector('table')!;
    table.getBoundingClientRect = () => ({ left: 0, right: 300, top: 0, bottom: 100, width: 300, height: 100 }) as DOMRect;
    for (const [index, row] of [...container.querySelectorAll('tr')].entries()) {
      const top = index === 0 ? -100 : (index - 1) * 40;
      row.getBoundingClientRect = () => ({ left: 0, right: 300, top, bottom: top + 40, width: 300, height: 40 }) as DOMRect;
    }
    act(() => pointer(container.querySelector('button')!, 'pointerdown', -80));
    act(() => pointer(window, 'pointermove', 75));
    await act(async () => pointer(window, 'pointerup', 75));
    expect(reorder).toHaveBeenCalledWith('a', 'd', false);
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
