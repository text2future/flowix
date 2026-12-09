import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoteEntry } from '@platform/tauri/client';
import type { TableField, TableRecord } from './model';

const mocks = vi.hoisted(() => ({ writeProperty: vi.fn() }));
vi.mock('@features/document/public/path-properties', () => ({ setDocumentProperties: mocks.writeProperty }));
vi.mock('@/lib/toast', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { useTableCellWriter } from './use-table-cell-writer';
import { builtinPresetTableField, builtinPresetValue } from './builtin-fields';

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: Error) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const record: TableRecord = { id: `rec_${'a'.repeat(32)}`, updated_at: '', note_path: 'note.md' };
const field: TableField = { id: `fld_${'b'.repeat(32)}`, type: 'Text', property_key: 'status' };
const note = { relativePath: 'note.md', icon: null, tags: [], colors: [], favorited: false, properties: { status: 'old' } } as unknown as NoteEntry;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function Probe({ generation }: { generation: number }) {
  const [notes, setNotes] = useState<NoteEntry[]>([note]);
  const sequenceRef = useRef(generation);
  sequenceRef.current = generation;
  const writer = useTableCellWriter({
    enabled: true,
    loadGeneration: generation,
    notebookPath: '/notebook',
    loadSequenceRef: sequenceRef,
    setNotes,
  });
  latestWriter = writer;
  latestNotes = notes;
  return <output>{String(notes[0]?.properties.status ?? '')}</output>;
}

let latestNotes: NoteEntry[] = [];
let latestWriter: ReturnType<typeof useTableCellWriter> | null = null;

afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = null;
  container = null;
  latestWriter = null;
  mocks.writeProperty.mockReset();
});

describe('useTableCellWriter', () => {
  it('keeps rapid boolean changes in the table-owned queue', async () => {
    const firstWrite = deferred<boolean>();
    const secondWrite = deferred<boolean>();
    mocks.writeProperty.mockReturnValueOnce(firstWrite.promise).mockReturnValueOnce(secondWrite.promise);
    root = createRoot(document.createElement('div'));
    await act(async () => root?.render(<Probe generation={1} />));
    const booleanField: TableField = { ...field, type: 'Boolean' };
    await act(async () => {
      latestWriter?.updateCell(record, note, booleanField, true);
      latestWriter?.updateCell(record, note, booleanField, false);
    });
    expect(mocks.writeProperty).toHaveBeenCalledTimes(1);
    await act(async () => { firstWrite.resolve(true); await firstWrite.promise; });
    expect(mocks.writeProperty).toHaveBeenCalledTimes(2);
    expect(mocks.writeProperty).toHaveBeenLastCalledWith('/notebook/note.md', { status: false }, { status: 'Boolean' });
    await act(async () => { secondWrite.resolve(true); await secondWrite.promise; });
    await expect(latestWriter!.flush()).resolves.toBe(true);
  });
  it('applies the latest generation rollback after a queued write fails', async () => {
    const firstWrite = deferred<boolean>();
    const secondWrite = deferred<boolean>();
    mocks.writeProperty.mockReturnValueOnce(firstWrite.promise).mockReturnValueOnce(secondWrite.promise);
    container = document.createElement('div');
    root = createRoot(container);

    await act(async () => root?.render(<Probe generation={1} />));
    await act(async () => { latestWriter?.updateCell(record, note, field, 'first'); });
    expect(mocks.writeProperty).toHaveBeenCalledTimes(1);

    await act(async () => root?.render(<Probe generation={2} />));
    await act(async () => { latestWriter?.updateCell(record, note, field, 'second'); });
    expect(container.textContent).toBe('second');
    const flush = latestWriter!.flush();
    let completed = false;
    void flush.then(() => { completed = true; });

    await act(async () => {
      firstWrite.resolve(true);
      await firstWrite.promise;
      await Promise.resolve();
    });
    expect(mocks.writeProperty).toHaveBeenCalledTimes(2);
    expect(completed).toBe(false);

    await act(async () => {
      secondWrite.reject(new Error('write failed'));
      await secondWrite.promise.catch(() => undefined);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.textContent).toBe('first');
    await expect(flush).resolves.toBe(false);
  });
});

it.each([
  ['__note_icon__', 'flowix_icon', 'star'],
  ['__note_tags__', 'tags', ['项目']],
  ['__note_colors__', 'flowix_colors', ['blue']],
  ['__note_pinned__', 'flowix_favorited', true],
  ['__note_description__', 'description', '说明'],
])('writes preset %s to its canonical note property and rolls back failed saves', async (id, key, value) => {
  const request = deferred<boolean>();
  mocks.writeProperty.mockReturnValueOnce(request.promise);
  container = document.createElement('div');
  root = createRoot(container);
  await act(async () => root?.render(<Probe generation={1} />));
  const field = builtinPresetTableField(id)!;
  const previous = builtinPresetValue(id, latestNotes[0]);
  await act(async () => { latestWriter?.updateCell(record, latestNotes[0], field, value); });
  expect(mocks.writeProperty).toHaveBeenCalledWith('/notebook/note.md', { [key]: value }, { [key]: field.type });
  expect(builtinPresetValue(id, latestNotes[0])).toEqual(value);
  await act(async () => { request.resolve(false); await request.promise; });
  expect(builtinPresetValue(id, latestNotes[0])).toEqual(previous);
  expect(latestWriter?.cellStatusesByRecord.get(record.id)?.get(id)?.error).toBeTruthy();
});
