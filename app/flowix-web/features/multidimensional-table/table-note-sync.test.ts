import { expect, it } from 'vitest';
import type { NoteEntry } from '@platform/tauri/client';
import { mergeTableNotes } from './table-note-sync';

const note = (properties: Record<string, unknown>): NoteEntry => ({
  relativePath: 'folder/note.md', title: 'note', preview: '', thumbnail: null,
  tags: [], todos: [], agents: [], createdAt: 0, updatedAt: 0,
  favorited: false, icon: null, colors: [], properties,
});

it('preserves locally pending edits while adopting other indexed changes', () => {
  const current = note({ edited: 'local', removed: undefined, untouched: 'old' });
  delete current.properties.removed;
  const incoming = note({ edited: 'stale', removed: 'stale', untouched: 'new' });
  const pending = new Map([['folder/note.md', new Set(['edited', 'removed'])]]);
  for (const fullSync of [false, true]) {
    const merged = mergeTableNotes([current], [incoming], fullSync, pending);
    expect(merged[0].properties).toEqual({ edited: 'local', untouched: 'new' });
  }
});

it('retains object identity when a single indexed note has not changed', () => {
  const current = note({ key: 'value' });
  const list = [current];
  expect(mergeTableNotes(list, [note({ key: 'value' })], false, new Map())).toBe(list);
});

it('retains identity when a stale update only differs in pending properties', () => {
  const current = note({ edited: 'local', untouched: 'same' });
  const list = [current];
  const incoming = note({ edited: 'stale', untouched: 'same' });
  const pending = new Map([['folder/note.md', new Set(['edited'])]]);
  expect(mergeTableNotes(list, [incoming], false, pending)).toBe(list);
  expect(mergeTableNotes(list, [incoming], true, pending)).toBe(list);
});

it('merges an individual update by normalized path and appends new notes', () => {
  const current = note({ value: 'old' });
  const incoming = { ...note({ value: 'new' }), relativePath: 'folder\\note.md' };
  const other = { ...note({ value: 'another' }), relativePath: 'other.md' };
  expect(mergeTableNotes([current], [incoming], false, new Map())).toEqual([incoming]);
  expect(mergeTableNotes([current], [other], false, new Map())).toEqual([current, other]);
  const list = [current];
  expect(mergeTableNotes(list, [], false, new Map())).toBe(list);
});
