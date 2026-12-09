import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  measure: vi.fn(), scrollToOffset: vi.fn(), scrollToIndex: vi.fn(),
  getVirtualItemForOffset: vi.fn(() => ({ key: 'b', start: 120 })),
  getOffsetForIndex: vi.fn(() => [200, 'start']),
  getVirtualItems: vi.fn(() => []), getTotalSize: vi.fn(() => 120), measureElement: vi.fn(),
}));
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: () => mock,
  defaultRangeExtractor: () => [],
}));
import { useTableVirtualWindow } from './use-table-virtual-window';

it('preserves the visible record offset while invalidating cached heights', async () => {
  const scroller = document.createElement('div');
  scroller.scrollTop = 135;
  const root = createRoot(document.createElement('div'));
  let remeasure = () => {};
  const ids = ['a', 'b', 'c'];
  function Probe() {
    const bodyRef = useRef<HTMLTableSectionElement>(null);
    ({ remeasure } = useTableVirtualWindow({ ids, bodyRef, scrollRoot: scroller, enabled: true }));
    return null;
  }
  try {
    await act(async () => root.render(<Probe />));
    act(() => remeasure());
    expect(mock.measure).toHaveBeenCalledOnce();
    expect(mock.getOffsetForIndex).toHaveBeenCalledWith(1, 'start');
    expect(mock.scrollToOffset).toHaveBeenCalledWith(215);
  } finally {
    act(() => root.unmount());
    vi.clearAllMocks();
  }
});
