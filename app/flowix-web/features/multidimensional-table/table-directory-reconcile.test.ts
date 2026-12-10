import { expect, it } from 'vitest';
import type { NoteEntry } from '@platform/tauri/client';
import { createTableDocument } from './model';
import { registerDirectoryNotes } from './table-directory-reconcile';

it('registers each new directory note once and respects exclusions', () => {
  const table = createTableDocument();
  const dir = `.flowix/database/${table.collection.id}`;
  table.dataset.records.exclude = [{ note_path: `${dir}/excluded.md` }];
  const notes = [`${dir}/new.md`, `${dir}/new.md`, `${dir}/excluded.md`, 'outside.md'].map((relativePath) => ({ relativePath } as NoteEntry));
  const next = registerDirectoryNotes(table, notes)!;
  expect(next.dataset.records.include.map((row) => row.note_path)).toEqual([`${dir}/new.md`]);
  expect(registerDirectoryNotes(next, notes)).toBeNull();
  expect(table.dataset.records.include).toEqual([]);
});
