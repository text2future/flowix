import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import type { TableRecord } from './model';
import { useTableRecordWindow } from './use-table-record-window';

it('appends pages, retains a new draft, and resets the window on view changes', async () => {
  const records: TableRecord[] = Array.from({ length: 45 }, (_, index) => ({ id: String(index), note_path: `${index}.md`, updated_at: '' }));
  const draft: TableRecord = { id: 'draft', note_path: '', updated_at: '' };
  let windowState!: ReturnType<typeof useTableRecordWindow>;
  function Probe({ viewId }: { viewId: string }) {
    windowState = useTableRecordWindow({ records, datasetRecords: [...records, draft], pageSize: 20,
      embedded: true, layout: 'table', viewId, loadGeneration: 1 });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe viewId="first" />));
    expect(windowState.visibleRecords).toHaveLength(20);
    act(() => { windowState.setPinnedIds(['draft']); windowState.setPendingRecordId('draft'); });
    expect(windowState.visibleRecords.at(-1)?.id).toBe('draft');
    expect(windowState.currentPage).toBe(0);
    act(() => windowState.setPage((page) => page + 1));
    expect(windowState.visibleRecords).toHaveLength(41);
    expect(windowState.visibleRecords.at(-1)?.id).toBe('draft');
    await act(async () => root.render(<Probe viewId="second" />));
    expect(windowState.currentPage).toBe(0);
    expect(windowState.visibleRecords).toHaveLength(20);
  } finally { act(() => root.unmount()); }
});

it('does not carry a pending record into a different view or loading mode', async () => {
  const records: TableRecord[] = Array.from({ length: 45 }, (_, index) => ({ id: String(index), note_path: `${index}.md`, updated_at: '' }));
  let state!: ReturnType<typeof useTableRecordWindow>;
  function Probe({ viewId, embedded, available }: { viewId: string; embedded: boolean; available: boolean }) {
    state = useTableRecordWindow({ records: available ? records : [], datasetRecords: records, pageSize: 20,
      embedded, layout: 'table', viewId, loadGeneration: 1 });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe viewId="first" embedded available={false} />));
    act(() => state.setPendingRecordId('40'));
    await act(async () => root.render(<Probe viewId="first" embedded available />));
    expect(state.currentPage).toBe(2);
    await act(async () => root.render(<Probe viewId="first" embedded available={false} />));
    act(() => state.setPendingRecordId('40'));
    await act(async () => root.render(<Probe viewId="second" embedded available />));
    expect(state.currentPage).toBe(0);
    await act(async () => root.render(<Probe viewId="second" embedded available={false} />));
    act(() => state.setPendingRecordId('40'));
    await act(async () => root.render(<Probe viewId="second" embedded={false} available />));
    expect(state.currentPage).toBe(0);
  } finally { act(() => root.unmount()); }
});
