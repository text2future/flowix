import type { NoteEntry } from '@platform/tauri/client';

/** A failed directory scan cannot establish that previously visible files vanished. */
export function retainUnscannedDirectoryNotes(current: NoteEntry[], entries: NoteEntry[], collectionId: string): NoteEntry[] {
  const prefix = `.flowix/database/${collectionId}/`;
  const indexed = new Set(entries.map((note) => note.relativePath.replace(/\\/g, '/')));
  const retained = current.filter((note) => {
    const path = note.relativePath.replace(/\\/g, '/');
    return path.startsWith(prefix) && !indexed.has(path);
  });
  return retained.length ? [...entries, ...retained] : entries;
}

export function mergeTableNotes(current: NoteEntry[], entries: NoteEntry[], needsTableSync: boolean, pending: ReadonlyMap<string, ReadonlySet<string>>): NoteEntry[] {
  const merge = (note: NoteEntry, previous: NoteEntry | undefined) => {
    const path = note.relativePath.replace(/\\/g, '/');
    const pendingKeys = pending.get(path);
    if (previous && pendingKeys?.size) {
      const properties = { ...note.properties };
      for (const propertyKey of pendingKeys) {
        if (Object.prototype.hasOwnProperty.call(previous.properties, propertyKey)) {
          properties[propertyKey] = previous.properties[propertyKey];
        } else {
          delete properties[propertyKey];
        }
      }
      const merged = { ...note, properties };
      return JSON.stringify(previous) === JSON.stringify(merged) ? previous : merged;
    }
    return previous && JSON.stringify(previous) === JSON.stringify(note) ? previous : note;
  };
  if (!needsTableSync) {
    const entry = entries[0];
    if (!entry) return current;
    const path = entry.relativePath.replace(/\\/g, '/');
    const index = current.findIndex((note) => note.relativePath.replace(/\\/g, '/') === path);
    if (index < 0) return [...current, merge(entry, undefined)];
    // Match the full-sync map's last-entry semantics if duplicate paths exist.
    let previous = current[index];
    for (let i = index + 1; i < current.length; i++) {
      if (current[i].relativePath.replace(/\\/g, '/') === path) previous = current[i];
    }
    const merged = merge(entry, previous);
    if (merged === current[index]) return current;
    const updated = [...current];
    updated[index] = merged;
    return updated;
  }
  const currentByPath = new Map(current.map((note) => [note.relativePath.replace(/\\/g, '/'), note]));
  const next = entries.map((entry) => merge(entry, currentByPath.get(entry.relativePath.replace(/\\/g, '/'))));
  return next.length === current.length && next.every((note, index) => note === current[index]) ? current : next;
}
