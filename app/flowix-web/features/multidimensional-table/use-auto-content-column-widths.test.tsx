import { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useAutoContentColumnWidths, type AutoColumnContent } from './use-auto-content-column-widths';

it('reuses text measurements across appended batches and measures edited values', async () => {
  const measureText = vi.fn((text: string) => ({ width: text.length * 10 }));
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ measureText, font: '' } as unknown as CanvasRenderingContext2D);
  let columns: AutoColumnContent[];
  function StableProbe() {
    const ref = useRef<HTMLTableElement>(null);
    const widths = useAutoContentColumnWidths(ref, columns);
    return <div><table ref={ref} data-width={widths.title} /></div>;
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const render = async (values: string[]) => {
    columns = [{ id: 'title', label: 'Title', type: 'text', textValues: values.map((text) => ({ text })) }];
    await act(async () => root.render(<StableProbe />));
  };
  try {
    await render(['first']);
    expect(measureText).toHaveBeenCalledTimes(1);
    await render(['first', 'second']);
    expect(measureText).toHaveBeenCalledTimes(2);
    await render(['edited', 'second']);
    expect(measureText).toHaveBeenCalledTimes(3);
    expect(container.querySelector('table')?.getAttribute('data-width')).toBe('120');
    await render(['a very long title', 'second']);
    expect(container.querySelector('table')?.getAttribute('data-width')).toBe('186');
    await render(['second']);
    expect(container.querySelector('table')?.getAttribute('data-width')).toBe('120');
  } finally {
    act(() => root.unmount());
    container.remove();
    canvas.mockRestore();
  }
});

it('remeasures chip widths when an observed chip changes size', async () => {
  let chipWidth = 130;
  let notifyResize!: (entries: ResizeObserverEntry[]) => void;
  class TestResizeObserver {
    constructor(callback: ResizeObserverCallback) { notifyResize = (entries) => callback(entries, this as unknown as ResizeObserver); }
    observe() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', TestResizeObserver);
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return { width: this.classList.contains('multidimensional-table__option-chip') ? chipWidth : 0 } as DOMRect;
  });
  function Probe() {
    const ref = useRef<HTMLTableElement>(null);
    const widths = useAutoContentColumnWidths(ref, [{ id: 'status', label: 'Status', type: 'chips', values: [['active']] }]);
    return <div><table ref={ref} data-width={widths.status} /></div>;
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<Probe />));
    expect(container.querySelector('table')?.getAttribute('data-width')).toBe('146');
    const chip = container.querySelector('.multidimensional-table__option-chip')!;
    chipWidth = 200;
    await act(async () => notifyResize([{ target: chip } as ResizeObserverEntry]));
    expect(container.querySelector('table')?.getAttribute('data-width')).toBe('216');
  } finally {
    act(() => root.unmount());
    container.remove();
    rect.mockRestore();
    canvas.mockRestore();
    vi.unstubAllGlobals();
  }
});

it('stops measuring after reaching maximum width and recomputes when that value disappears', async () => {
  const measureText = vi.fn((text: string) => ({ width: text.length * 10 }));
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ measureText, font: '' } as unknown as CanvasRenderingContext2D);
  const longest = 'x'.repeat(40);
  const next = 'y'.repeat(20);
  let columns: AutoColumnContent[] = [];
  function Probe() {
    const ref = useRef<HTMLTableElement>(null);
    const widths = useAutoContentColumnWidths(ref, columns);
    return <div><table ref={ref} data-width={widths.title} /></div>;
  }
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  try {
    columns = [{ id: 'title', label: 'Title', type: 'text', textValues: [{ text: longest }, { text: next }] }];
    await act(async () => root.render(<Probe />));
    expect(container.querySelector('table')?.getAttribute('data-width')).toBe('320');
    expect(measureText).toHaveBeenCalledTimes(1);
    columns = [{ ...columns[0], textValues: [{ text: next }] }];
    await act(async () => root.render(<Probe />));
    expect(container.querySelector('table')?.getAttribute('data-width')).toBe('216');
    expect(measureText).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    container.remove();
    canvas.mockRestore();
  }
});
