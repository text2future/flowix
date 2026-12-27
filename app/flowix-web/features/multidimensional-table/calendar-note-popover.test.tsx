import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { CalendarNotePopover } from './calendar-note-popover';

it('keeps calendar create and edit actions wired to the existing session', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const props: ComponentProps<typeof CalendarNotePopover> = {
    open: true, anchorRect: new DOMRect(20, 20, 20, 20), title: '会议纪要',
    editing: false, disabled: false, saving: false,
    fields: [], values: {}, fieldLabel: (field) => field.id,
    onFieldChange: vi.fn(), onTitleChange: vi.fn(), onOpenChange: vi.fn(),
    onSave: vi.fn(), onCancel: vi.fn(),
  };
  const button = (name: string) => Array.from(document.querySelectorAll('button'))
    .find((item) => item.textContent?.trim() === name);
  try {
    await act(async () => root.render(<CalendarNotePopover {...props} />));
    expect(document.querySelector<HTMLTextAreaElement>('textarea[aria-label="笔记名称"]')?.value).toBe('会议纪要');
    await act(async () => button('保存')?.click());
    await act(async () => button('取消')?.click());
    expect(props.onSave).toHaveBeenCalledOnce();
    expect(props.onCancel).toHaveBeenCalledOnce();

    await act(async () => root.render(<CalendarNotePopover {...props} editing saving />));
    expect(button('取消')).toBeUndefined();
    expect(button('保存')?.disabled).toBe(true);
    expect(button('打开')?.disabled).toBe(true);
    const openNote = vi.fn();
    await act(async () => root.render(<CalendarNotePopover {...props} editing onOpenNote={openNote} />));
    await act(async () => button('打开')?.click());
    expect(openNote).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
});
