import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { NoteEntry } from '@platform/tauri/client';
import { createTableDocument } from './model';
import { findUnlinkedTableNotes, TableUnlinkedNotes } from './table-unlinked-notes';

it('offers only indexed directory notes that are neither linked, collected nor excluded', () => {
  const table = createTableDocument();
  const base = `.flowix/database/${table.collection.id}/`;
  const note = (name: string) => ({ relativePath: `${base}${name}.md`, title: name }) as NoteEntry;
  table.dataset.records.include = [{ id: 'r', note_path: `${base}linked.md`, updated_at: '' }];
  table.dataset.records.exclude = [{ note_path: `${base}excluded.md` }];
  const collected = [{ id: 'auto', note_path: `${base}collected.md`, updated_at: '' }];
  const candidate = note('unlinked');
  const result = findUnlinkedTableNotes(table, collected, [note('linked'), note('excluded'), note('collected'), candidate, { relativePath: 'elsewhere.md' } as NoteEntry]);
  expect(result).toEqual([candidate]);
  const onLink = vi.fn();
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    act(() => root.render(<TableUnlinkedNotes notes={result} missing={[]} disabled={false} onLink={onLink} onRelink={() => {}} />));
    act(() => host.querySelector('button')!.click());
    expect(onLink).toHaveBeenCalledExactlyOnceWith(candidate);
  } finally { act(() => root.unmount()); }
});

it('lets the user choose an old path before replacing its association', () => {
  const note = { relativePath: '.flowix/database/col/new.md', title: 'new' } as NoteEntry;
  const missing = [{ id: 'old-record', note_path: '.flowix/database/col/old.md', updated_at: '' }];
  const onRelink = vi.fn();
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    act(() => root.render(<TableUnlinkedNotes notes={[note]} missing={missing} disabled={false} onLink={() => {}} onRelink={onRelink} />));
    const select = host.querySelector('select')!;
    act(() => { select.value = 'old-record'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    act(() => host.querySelector('button')!.click());
    expect(onRelink).toHaveBeenCalledExactlyOnceWith(note, 'old-record');
  } finally { act(() => root.unmount()); }
});
