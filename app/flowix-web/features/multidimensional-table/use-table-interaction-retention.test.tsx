import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useTableInteractionRetention } from './use-table-interaction-retention';

it('retains an editor row while its portal is open and releases it after focus leaves', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  let retention!: ReturnType<typeof useTableInteractionRetention>;
  let pending: FrameRequestCallback | null = null;
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { pending = callback; return 1; });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => { pending = null; });
  function Probe() {
    const table = useRef<HTMLTableElement>(null);
    retention = useTableInteractionRetention(table, 'view');
    return <table ref={table}><tbody><tr data-table-record="a"><td><button>edit</button></td></tr></tbody></table>;
  }
  const flush = () => { const callback = pending; pending = null; if (callback) (callback as FrameRequestCallback)(0); };
  try {
    await act(async () => root.render(<Probe />));
    act(() => retention.retain('a'));
    const portal = document.createElement('div');
    portal.setAttribute('data-flowix-surface', 'popover');
    document.body.append(portal);
    act(() => { window.dispatchEvent(new Event('flowix:multidimensional-table-scroll')); flush(); });
    expect(retention.retainedIds).toEqual(['a']);
    portal.remove();
    act(() => { window.dispatchEvent(new Event('flowix:multidimensional-table-scroll')); flush(); });
    expect(retention.retainedIds).toEqual([]);
  } finally {
    act(() => root.unmount());
    request.mockRestore();
    cancel.mockRestore();
    container.remove();
  }
});
