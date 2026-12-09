import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TableVirtualPrototype } from './test-support/table-virtual-prototype';

it.each([190, 1000, 5000])('keeps %i rendered rows bounded after a large jump and provides a full-render comparison', async (count) => {
  const records = Array.from({ length: count }, (_, index) => ({ id: String(index), cells: [`Book ${index}`] }));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(600);
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.tagName === 'TR' ? 40 : 200;
  });
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const scroll = container.querySelector('[data-testid="prototype-scroll"]') as HTMLElement | null;
    const top = this.tagName === 'TBODY' ? -(scroll?.scrollTop ?? 0) : 0;
    return new DOMRect(0, top, 600, this.tagName === 'TR' ? 40 : 200);
  });
  try {
    await act(async () => root.render(<TableVirtualPrototype records={records} columns={['Book']} height={200} estimate={40} overscan={2} />));
    const scroll = container.querySelector<HTMLElement>('[data-testid="prototype-scroll"]')!;
    expect(container.querySelectorAll('[data-record-id]').length).toBeLessThan(12);
    await act(async () => { scroll.scrollTop = 4000; scroll.dispatchEvent(new Event('scroll', { bubbles: true })); });
    expect(container.querySelector('[data-record-id="100"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-record-id]').length).toBeLessThan(12);
    await act(async () => root.render(<TableVirtualPrototype records={records} columns={['Book']} height={200} estimate={40} virtual={false} />));
    expect(container.querySelectorAll('[data-record-id]')).toHaveLength(count);
  } finally {
    act(() => root.unmount());
    rect.mockRestore();
    width.mockRestore();
    height.mockRestore();
    container.remove();
  }
});

it('accounts for content above the table in a shared scroller', async () => {
  const records = Array.from({ length: 190 }, (_, index) => ({ id: String(index), cells: [`Book ${index}`] }));
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(600);
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.tagName === 'TR' ? 40 : 200;
  });
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const scroll = container.querySelector('[data-testid="prototype-scroll"]') as HTMLElement | null;
    const top = this.tagName === 'TBODY' ? 300 - (scroll?.scrollTop ?? 0) : 0;
    return new DOMRect(0, top, 600, this.tagName === 'TR' ? 40 : 200);
  });
  try {
    await act(async () => root.render(<TableVirtualPrototype records={records} columns={['Book']} height={200} estimate={40} overscan={2} />));
    const scroll = container.querySelector<HTMLElement>('[data-testid="prototype-scroll"]')!;
    await act(async () => { scroll.scrollTop = 4300; scroll.dispatchEvent(new Event('scroll', { bubbles: true })); });
    expect(container.querySelector('[data-record-id="100"]')).not.toBeNull();
    expect(container.querySelectorAll('[data-record-id]').length).toBeLessThan(12);
  } finally {
    act(() => root.unmount());
    rect.mockRestore();
    width.mockRestore();
    height.mockRestore();
    container.remove();
  }
});
