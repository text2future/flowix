import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import type { NoteEntry } from '@platform/tauri/client';
import { createTableDocument } from './model';
import { useTableRecords } from './use-table-records';

it('keeps condition record identity across filter changes while updating the active view', async () => {
  const document = createTableDocument();
  document.dataset.filter = { path: '', match: 'all', conditions: [{ field: 'status', op: 'eq', value: 'open' }] };
  const path = `.flowix/database/${document.collection.id}/a.md`;
  const note = (status: string): NoteEntry => ({ relativePath: path, title: 'a', preview: '', thumbnail: null,
    tags: [], todos: [], agents: [], createdAt: 1, updatedAt: 1, favorited: false, icon: null, colors: [], properties: { status } });
  let result!: ReturnType<typeof useTableRecords>;
  function Probe({ notes }: { notes: NoteEntry[] }) {
    result = useTableRecords({ document, notes, fields: document.dataset.schema.fields, view: document.views.items[0],
      noteForRecord: (record) => notes.find((item) => item.relativePath === record.note_path) });
    return null;
  }
  const root = createRoot(window.document.createElement('div'));
  try {
    await act(async () => root.render(<Probe notes={[note('open')]} />));
    expect(result.visibleRecords).toHaveLength(1);
    const id = result.visibleRecords[0].id;
    expect(result.conditionRecordIds.has(id)).toBe(true);
    await act(async () => root.render(<Probe notes={[note('closed')]} />));
    expect(result.visibleRecords).toHaveLength(0);
    await act(async () => root.render(<Probe notes={[note('open')]} />));
    expect(result.visibleRecords[0].id).toBe(id);
    expect(result.datasetRecords).toEqual(result.conditionRecords);
  } finally { act(() => root.unmount()); }
});
