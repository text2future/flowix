import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

const control = vi.hoisted(() => ({ setOpen: (_open: boolean) => {} }));
vi.mock('@shared/ui/popover', () => ({
  Popover: ({ children, open, onOpenChange }: { children: React.ReactNode; open: boolean; onOpenChange: (open: boolean) => void }) => {
    control.setOpen = onOpenChange;
    return <div data-open={open}>{children}</div>;
  },
  PopoverTrigger: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  PopoverContent: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock('@features/document/public/table-property-input-api', () => ({ usePropertyValueTypography: () => ({}) }));
import { TableTextValueInput } from './table-text-value-input';

it('waits for IME composition to finish before committing a requested close', () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const save = vi.fn();
  try {
    act(() => root.render(<TableTextValueInput value="old" onChange={save} />));
    act(() => control.setOpen(true));
    const input = container.querySelector('textarea')!;
    act(() => input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
    act(() => control.setOpen(false));
    expect(save).not.toHaveBeenCalled();
    expect(container.querySelector('[data-open]')?.getAttribute('data-open')).toBe('true');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '完成');
    act(() => input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '完成' })));
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith('完成');
    expect(container.querySelector('[data-open]')?.getAttribute('data-open')).toBe('false');
  } finally { act(() => root.unmount()); container.remove(); }
});

it('keeps an invalid IME result open instead of saving it', () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const save = vi.fn();
  try {
    act(() => root.render(<TableTextValueInput value="https://example.com" validate={(value) => value.startsWith('https://')} onChange={save} />));
    act(() => control.setOpen(true));
    const input = container.querySelector('textarea')!;
    act(() => input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true })));
    act(() => control.setOpen(false));
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '无效');
    act(() => input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '无效' })));
    expect(save).not.toHaveBeenCalled();
    expect(container.querySelector('[data-open]')?.getAttribute('data-open')).toBe('true');
    expect(input.getAttribute('aria-invalid')).toBe('true');
  } finally { act(() => root.unmount()); container.remove(); }
});
