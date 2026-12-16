import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TableField, TableRecord } from './model';
import { NOTE_CREATED_AT_FIELD_ID, NOTE_UPDATED_AT_FIELD_ID } from './model';
import { TableCalendarView } from './table-secondary-views';

const titleField: TableField = { id: 'note', type: 'primary', property_key: 'note' };
const first: TableRecord = { id: 'first', note_path: 'first.md', updated_at: '' };
const second: TableRecord = { id: 'second', note_path: 'second.md', updated_at: '' };
let root: Root | null = null;
let container: HTMLDivElement | null = null;

function pointer(source: HTMLElement, type: string, x: number, y: number) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    button: { value: 0 },
    clientX: { value: x },
    clientY: { value: y },
  });
  act(() => source.dispatchEvent(event));
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  Reflect.deleteProperty(document, 'elementFromPoint');
});

describe('TableCalendarView interactions', () => {
  it('opens a note card when clicked in a read-only calendar', () => {
    container = document.createElement('div');
    root = createRoot(container);
    const onOpenRecord = vi.fn();
    const days = [{ date: new Date(2026, 9, 12), iso: '2026-10-12', inMonth: true }];
    act(() => root?.render(<TableCalendarView
      cursor={new Date(2026, 9, 1)}
      onCursorChange={vi.fn()}
      days={days}
      groups={new Map([['2026-10-12', [first]]])}
      dateFieldId="created"
      titleField={titleField}
      renderValue={(record) => record.note_path}
      onMoveRecord={vi.fn()}
      onOpenRecord={onOpenRecord}
      canMoveRecords={false}
    />));
    const card = container.querySelector<HTMLElement>('[data-calendar-record="first"]')!;
    act(() => card.click());
    expect(onOpenRecord).toHaveBeenCalledWith('first');
  });

  it.each(['due', NOTE_CREATED_AT_FIELD_ID, NOTE_UPDATED_AT_FIELD_ID])('opens a %s day on native double click inside an embedded editor and ignores note cards', (dateFieldId) => {
    container = document.createElement('div');
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    container.setAttribute('contenteditable', 'false');
    editor.appendChild(container);
    root = createRoot(container);
    const onDoubleClickDate = vi.fn();
    const days = [12, 13, 14, 15, 16, 17, 18].map((day) => ({
      date: new Date(2026, 9, day),
      iso: `2026-10-${String(day).padStart(2, '0')}`,
      inMonth: true,
    }));
    act(() => root?.render(<TableCalendarView
      cursor={new Date(2026, 9, 1)}
      onCursorChange={vi.fn()}
      days={days}
      groups={new Map([['2026-10-12', [first]]])}
      dateFieldId={dateFieldId}
      canMoveRecords={dateFieldId === 'due'}
      titleField={titleField}
      renderValue={(record) => record.note_path}
      onMoveRecord={vi.fn()}
      onDoubleClickDate={onDoubleClickDate}
    />));

    const firstDay = container.querySelector<HTMLElement>('[data-calendar-date="2026-10-12"]')!;
    act(() => firstDay.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(onDoubleClickDate).not.toHaveBeenCalled();
    act(() => firstDay.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(onDoubleClickDate).toHaveBeenCalledTimes(1);
    expect(onDoubleClickDate).toHaveBeenCalledWith('2026-10-12', expect.anything());

    const card = firstDay.querySelector<HTMLElement>('[data-calendar-record="first"]')!;
    act(() => card.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
    expect(onDoubleClickDate).toHaveBeenCalledTimes(1);
  });

  it('moves a note between day cells and keeps its time value', () => {
    container = document.createElement('div');
    root = createRoot(container);
    const onMoveRecord = vi.fn();
    const days = [12, 13, 14, 15, 16, 17, 30].map((day) => ({
      date: new Date(2026, 9, day),
      iso: `2026-10-${String(day).padStart(2, '0')}`,
      inMonth: true,
    }));
    act(() => root?.render(<TableCalendarView
      cursor={new Date(2026, 9, 1)}
      onCursorChange={vi.fn()}
      days={days}
      groups={new Map([['2026-10-12', [first]]])}
      dateFieldId="due"
      titleField={titleField}
      renderValue={(record) => record.note_path}
      dateValueForRecord={() => '2026-10-12T21:43'}
      onMoveRecord={onMoveRecord}
    />));

    const source = container.querySelector<HTMLElement>('[data-calendar-date="2026-10-12"] [data-calendar-record="first"]')!;
    const destination = container.querySelector<HTMLElement>('[data-calendar-date="2026-10-30"]')!;
    expect(source.closest('button')).toBeNull();
    Object.defineProperty(source, 'setPointerCapture', { configurable: true, value: vi.fn() });
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => destination });

    pointer(source, 'pointerdown', 10, 10);
    pointer(source, 'pointermove', 30, 30);
    expect(destination.dataset.calendarDropTarget).toBe('true');
    expect(document.querySelector('[data-calendar-floating-preview]')).not.toBeNull();
    pointer(source, 'pointerup', 30, 30);

    expect(onMoveRecord).toHaveBeenCalledWith('first', 'due', '2026-10-30T21:43');
    expect(document.querySelector('[data-calendar-floating-preview]')).toBeNull();
  });

  it('can drag a note from the expanded day list', () => {
    container = document.createElement('div');
    root = createRoot(container);
    const onMoveRecord = vi.fn();
    const days = [12, 13, 14, 15, 16, 17, 30].map((day) => ({
      date: new Date(2026, 9, day),
      iso: `2026-10-${String(day).padStart(2, '0')}`,
      inMonth: true,
    }));
    const third = { ...first, id: 'third', note_path: 'third.md' };
    const fourth = { ...first, id: 'fourth', note_path: 'fourth.md' };
    act(() => root?.render(<TableCalendarView
      cursor={new Date(2026, 9, 1)}
      onCursorChange={vi.fn()}
      days={days}
      groups={new Map([['2026-10-12', [first, second, third, fourth]]])}
      dateFieldId="due"
      titleField={titleField}
      renderValue={(record) => record.note_path}
      onMoveRecord={onMoveRecord}
    />));

    const more = container.querySelector<HTMLButtonElement>('[data-calendar-date="2026-10-12"] button')!;
    act(() => more.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const source = document.querySelector<HTMLElement>('[data-calendar-record="fourth"]')!;
    const destination = container.querySelector<HTMLElement>('[data-calendar-date="2026-10-30"]')!;
    Object.defineProperty(source, 'setPointerCapture', { configurable: true, value: vi.fn() });
    Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => destination });

    pointer(source, 'pointerdown', 10, 10);
    pointer(source, 'pointermove', 30, 30);
    pointer(source, 'pointerup', 30, 30);

    expect(onMoveRecord).toHaveBeenCalledWith('fourth', 'due', '2026-10-30');
  });

  it.each([1000, 5000])('bounds the initial expanded day list for %i records', async (count) => {
    container = document.createElement('div');
    root = createRoot(container);
    const records = Array.from({ length: count }, (_, index): TableRecord => ({
      id: `daily-${index}`,
      note_path: `daily-${index}.md`,
      updated_at: '',
    }));
    const days = [{ date: new Date(2026, 9, 12), iso: '2026-10-12', inMonth: true }];
    await act(async () => root?.render(<TableCalendarView
      cursor={new Date(2026, 9, 1)}
      onCursorChange={vi.fn()}
      days={days}
      groups={new Map([['2026-10-12', records]])}
      dateFieldId="due"
      titleField={titleField}
      renderValue={(record) => record.note_path}
      onMoveRecord={vi.fn()}
    />));

    const more = container.querySelector<HTMLButtonElement>('[data-calendar-date="2026-10-12"] button')!;
    await act(async () => more.click());

    const mountedCards = document.querySelectorAll('[data-calendar-record]');
    expect(mountedCards.length).toBeLessThan(30);
    expect(mountedCards.length).toBeGreaterThan(0);
    expect(document.querySelector(`[data-calendar-record="daily-${count - 1}"]`)).toBeNull();
  });
});

it('allows keyboard opening of calendar records and bounded page navigation in an expanded day', async () => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const records = Array.from({ length: 25 }, (_, index): TableRecord => ({ id: `key-${index}`, note_path: `key-${index}.md`, updated_at: '' }));
  const open = vi.fn();
  await act(async () => root?.render(<TableCalendarView cursor={new Date(2026, 9, 1)} onCursorChange={vi.fn()}
    days={[{ date: new Date(2026, 9, 12), iso: '2026-10-12', inMonth: true }]}
    groups={new Map([['2026-10-12', records]])} dateFieldId="due" titleField={titleField}
    renderValue={(record) => record.note_path} onMoveRecord={vi.fn()} onOpenRecord={open} />));
  const firstCard = container.querySelector<HTMLElement>('[data-calendar-record="key-0"]')!;
  expect(firstCard.getAttribute('role')).toBe('button');
  act(() => firstCard.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
  expect(open).toHaveBeenCalledWith('key-0');
  // Assistive technology can activate a role=button via a synthesized click.
  act(() => firstCard.click());
  expect(open).toHaveBeenCalledTimes(2);
  const more = container.querySelector<HTMLButtonElement>('[data-calendar-date="2026-10-12"] button')!;
  await act(async () => more.click());
  const toggle = document.querySelector<HTMLButtonElement>('[aria-pressed="false"]')!;
  act(() => toggle.click());
  expect(document.querySelector('[data-calendar-record="key-19"]')).not.toBeNull();
  expect(document.querySelector('[data-calendar-record="key-20"]')).toBeNull();
  const next = [...document.querySelectorAll('button')].find((button) => button.textContent === '下一页')!;
  act(() => next.click());
  const last = document.querySelector<HTMLElement>('[data-calendar-record="key-24"]')!;
  expect(last).not.toBeNull();
  act(() => last.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true })));
  expect(open).toHaveBeenCalledWith('key-24');
});

it('displays a newly positioned note even when its day has more cards than fit', () => {
  container = document.createElement('div');
  root = createRoot(container);
  const days = Array.from({ length: 42 }, (_, index) => {
    const date = new Date(2026, 9, index + 1);
    return { date, iso: `day-${index}`, inMonth: date.getMonth() === 9 };
  });
  act(() => root?.render(<TableCalendarView
    cursor={new Date(2026, 9, 1)}
    onCursorChange={vi.fn()}
    days={days}
    groups={new Map([['day-0', [first, second]]])}
    positionedRecordId={second.id}
    dateFieldId="created"
    titleField={titleField}
    renderValue={(record) => record.note_path}
    onMoveRecord={vi.fn()}
  />));

  const cell = container.querySelector('[data-calendar-date="day-0"]');
  expect(cell?.querySelector('[data-calendar-record="second"]')).not.toBeNull();
  expect(cell?.querySelector('button[aria-label*="查看全部"]')).not.toBeNull();
});
