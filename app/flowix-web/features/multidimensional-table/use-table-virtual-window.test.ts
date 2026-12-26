import { describe, expect, it, vi } from 'vitest';
import { act, createElement, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { tableGroupRows } from './view-index';
import { tableVirtualSegments, useTableVirtualWindow } from './use-table-virtual-window';

describe('table virtual segments', () => {
  it('preserves offsets for separated retained rows with a scroll margin', () => {
    expect(tableVirtualSegments([
      { index: 0, key: 'a', start: 100, end: 140 },
      { index: 5, key: 'f', start: 300, end: 350 },
    ], 400, 100)).toEqual([
      { type: 'row', index: 0, id: 'a' },
      { type: 'spacer', key: 'before-5', size: 160 },
      { type: 'row', index: 5, id: 'f' },
      { type: 'spacer', key: 'after', size: 150 },
    ]);
  });
  it('reserves the entire body before the first viewport measurement', () => {
    expect(tableVirtualSegments([], 7600, 40)).toEqual([{ type: 'spacer', key: 'after', size: 7600 }]);
  });
  it('keeps the leading spacer key when the window jumps', () => {
    for (const index of [20, 120]) {
      expect(tableVirtualSegments([
        { index, key: `row-${index}`, start: index * 40, end: (index + 1) * 40 },
      ], 7600, 0)[0]).toEqual({ type: 'spacer', key: 'before', size: index * 40 });
    }
  });
});

it('uses a bounded fallback and retains requested records before the root is measured', async () => {
  const ids = Array.from({ length: 190 }, (_, index) => `row-${index}`);
  let result!: ReturnType<typeof useTableVirtualWindow>;
  function Probe() {
    const bodyRef = useRef<HTMLTableSectionElement>(null);
    result = useTableVirtualWindow({ ids, scrollRoot: null, bodyRef, enabled: true, retainedIds: ['row-100'] });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(createElement(Probe)));
    const rows = result.segments.filter((segment) => segment.type === 'row');
    expect(rows).toHaveLength(17);
    expect(rows.at(-1)).toEqual({ type: 'row', index: 100, id: 'row-100' });
    expect(result.totalSize).toBe(7600);
    expect(result.scrollToRecord('missing')).toBe(false);
  } finally { act(() => root.unmount()); }
});

it('coalesces scroll geometry reads and cancels pending work on unmount', async () => {
  const scroller = document.createElement('div');
  document.body.append(scroller);
  const root = createRoot(scroller);
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    const id = ++nextFrame;
    frames.set(id, callback);
    return id;
  });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames.delete(id); });
  let bodyReads = 0;
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.tagName === 'TBODY') bodyReads += 1;
    return new DOMRect(0, 0, 400, 200);
  });
  function Probe() {
    const bodyRef = useRef<HTMLTableSectionElement>(null);
    useTableVirtualWindow({ ids: [], scrollRoot: scroller, bodyRef, enabled: true });
    return createElement('table', null, createElement('tbody', { ref: bodyRef }));
  }
  try {
    await act(async () => root.render(createElement(Probe)));
    const initialReads = bodyReads;
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
      scroller.dispatchEvent(new Event('scroll'));
      scroller.dispatchEvent(new Event('scroll'));
    });
    expect(bodyReads).toBe(initialReads);
    expect(frames.size).toBe(1);
    act(() => {
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(0));
    });
    expect(bodyReads).toBe(initialReads + 1);
    act(() => scroller.dispatchEvent(new Event('scroll')));
    expect(frames.size).toBe(1);
    act(() => root.unmount());
    expect(frames.size).toBe(0);
  } finally {
    rect.mockRestore();
    request.mockRestore();
    cancel.mockRestore();
    scroller.remove();
  }
});

it('removes its scroll listener when the collection scroll root changes', async () => {
  const first = document.createElement('div');
  const second = document.createElement('div');
  const container = document.createElement('div');
  document.body.append(first, second, container);
  const root = createRoot(container);
  const remove = vi.spyOn(first, 'removeEventListener');
  const add = vi.spyOn(second, 'addEventListener');
  const ids = ['a'];
  function Probe({ scroller }: { scroller: HTMLDivElement }) {
    const bodyRef = useRef<HTMLTableSectionElement>(null);
    useTableVirtualWindow({ ids, scrollRoot: scroller, bodyRef, enabled: true });
    return createElement('table', null, createElement('tbody', { ref: bodyRef }));
  }
  try {
    await act(async () => root.render(createElement(Probe, { scroller: first })));
    await act(async () => root.render(createElement(Probe, { scroller: second })));
    expect(remove.mock.calls.some(([type]) => type === 'scroll')).toBe(true);
    expect(add.mock.calls.some(([type]) => type === 'scroll')).toBe(true);
  } finally {
    act(() => root.unmount());
    remove.mockRestore();
    add.mockRestore();
    first.remove();
    second.remove();
    container.remove();
  }
});


it('bounds the initial grouped window for thousands of records and retains an offscreen row', async () => {
  const records = Array.from({ length: 5000 }, (_, index) => ({ id: String(index), note_path: `${index}.md`, updated_at: '' }));
  const items = tableGroupRows([{ label: 'A', records }], records, new Set());
  const ids = items.map((item) => item.id);
  let result!: ReturnType<typeof useTableVirtualWindow>;
  function Probe() {
    const bodyRef = useRef<HTMLTableSectionElement>(null);
    result = useTableVirtualWindow({ ids, scrollRoot: null, bodyRef, enabled: true, retainedIds: [ids[4000]] });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(createElement(Probe)));
    const mounted = result.segments.filter((segment) => segment.type === 'row');
    expect(mounted).toHaveLength(17);
    expect(mounted[0]).toMatchObject({ id: ids[0] });
    expect(mounted.at(-1)).toMatchObject({ id: ids[4000] });
    expect(result.totalSize).toBe(ids.length * 40);
  } finally { act(() => root.unmount()); }
});
