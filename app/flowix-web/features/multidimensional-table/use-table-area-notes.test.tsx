import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createTableDocument } from './model';
import { useTableAreaNotes, type UseTableAreaNotesInput } from './use-table-area-notes';

const mocks = vi.hoisted(() => ({ select: vi.fn(), importNote: vi.fn(), toast: vi.fn() }));
vi.mock('@platform/tauri/client', () => ({ collections: { importNote: mocks.importNote }, dialogs: { selectFiles: mocks.select } }));
vi.mock('@/lib/toast', () => ({ toast: { error: mocks.toast } }));

it('imports selected Markdown into the collection and retains successful results when another file fails', async () => {
  const table = createTableDocument();
  const entry = { relativePath: `.flowix/database/${table.collection.id}/first.md`, title: 'first' };
  mocks.select.mockResolvedValue(['/external/first.md', '/external/second.md']);
  mocks.importNote.mockResolvedValueOnce({ notePath: entry.relativePath, entry, collectionContent: 'updated' })
    .mockRejectedValueOnce(new Error('import failed'));
  const setNotes = vi.fn();
  const setSaving = vi.fn();
  const acceptContent = vi.fn(() => true);
  const session = {
    document: table, saving: false, setSaving, loadSequenceRef: { current: 1 }, isCurrentSession: () => true,
    resolvedNotebookId: 'nb', setNotes, reportSaveFailure: vi.fn(), acceptContent, requestTableReload: vi.fn(),
  } as unknown as UseTableAreaNotesInput['session'];
  let latest!: ReturnType<typeof useTableAreaNotes>;
  function Probe() {
    latest = useTableAreaNotes({ session, editable: true, saving: false, notebookPath: '/notebook', noteField: table.dataset.schema.fields[0], datasetRecords: [], noteForRecord: () => undefined, createBlankNote: async () => {} });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    await act(async () => latest.areaMenuItems.find((item) => item.key === 'import-notes')!.onSelect());
    expect(mocks.importNote).toHaveBeenCalledTimes(2);
    expect(mocks.importNote).toHaveBeenCalledWith('nb', table.collection.id, '/external/first.md');
    expect(acceptContent).toHaveBeenCalledWith('updated');
    const merge = setNotes.mock.calls[0][0];
    expect(merge([])).toEqual([entry]);
    expect(setSaving.mock.calls.map(([value]) => value)).toEqual([true, false]);
    expect(mocks.toast).toHaveBeenCalledTimes(1);
  } finally { act(() => root.unmount()); }
});
