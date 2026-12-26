import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import type { TableRecord } from './model';
import { useTableRowSelection } from './use-table-row-selection';

it('selects the current batch, prunes filtered records, and retains a selected draft', async () => {
  const first = { id: 'first', note_path: 'first.md', updated_at: '' };
  const second = { id: 'second', note_path: 'second.md', updated_at: '' };
  const draft = { id: 'draft', note_path: '', updated_at: '' };
  const datasetRecords = [first, second, draft];
  const tableElementRef = { current: null };
  let selection!: ReturnType<typeof useTableRowSelection>;
  function Probe({ visibleRecords, renderedTableRecords }: {
    visibleRecords: TableRecord[];
    renderedTableRecords: TableRecord[];
  }) {
    selection = useTableRowSelection({ datasetRecords, visibleRecords, renderedTableRecords, tableElementRef });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe visibleRecords={[first, second]} renderedTableRecords={[first, draft]} />));
    act(() => selection.toggleAllTableRecords());
    expect(selection.selectedTableRecordIds).toEqual(new Set(['first', 'draft']));
    expect(selection.selectedRenderedRecordCount).toBe(2);

    await act(async () => root.render(<Probe visibleRecords={[second]} renderedTableRecords={[second, draft]} />));
    expect(selection.selectedTableRecordIds).toEqual(new Set(['draft']));
    expect(selection.selectedRenderedRecordCount).toBe(1);

    act(() => selection.selectForContextMenu(draft.id));
    expect(selection.selectedTableRecordIds).toEqual(new Set(['draft']));
    act(() => selection.selectForContextMenu(second.id));
    expect(selection.selectedTableRecordIds).toEqual(new Set(['second']));
  } finally {
    act(() => root.unmount());
  }
});
