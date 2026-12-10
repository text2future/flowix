import { reviseCollection } from '@features/collection/public/model-api';
import type { NoteEntry } from '@platform/tauri/client';
import { createUuidV7, type MultidimensionalTableDocument } from './model';
import { isTableDatabaseNote } from './table-database-filter';

/** Build an index update only from a successfully scanned directory. */
export function registerDirectoryNotes(document: MultidimensionalTableDocument, notes: NoteEntry[]): MultidimensionalTableDocument | null {
  const known = new Set([
    ...document.dataset.records.include.map((item) => item.note_path.replace(/\\/g, '/')),
    ...document.dataset.records.exclude.map((item) => item.note_path.replace(/\\/g, '/')),
  ]);
  const added = notes.flatMap((note) => {
    const path = note.relativePath.replace(/\\/g, '/');
    if (!isTableDatabaseNote(document, path) || known.has(path)) return [];
    known.add(path);
    return [{ id: `rec_${createUuidV7()}`, note_path: path, updated_at: new Date().toISOString() }];
  });
  if (!added.length) return null;
  return { ...document, collection: reviseCollection(document.collection), dataset: { ...document.dataset,
    records: { ...document.dataset.records, include: [...document.dataset.records.include, ...added] } } };
}
