import type { NoteEntry } from '@platform/tauri/client';

export function mergeTableNotes(current: NoteEntry[], entries: NoteEntry[], needsTableSync: boolean, pending: ReadonlyMap<string, ReadonlySet<string>>): NoteEntry[] {
  const currentByPath = new Map(current.map((note) => [note.relativePath.replace(/\\/g, '/'), note]));
  const merge = (note: NoteEntry) => {
    const path = note.relativePath.replace(/\\/g, '/');
    const previous = currentByPath.get(path);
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
      return { ...note, properties };
    }
    return previous && JSON.stringify(previous) === JSON.stringify(note) ? previous : note;
  };
  const next = needsTableSync ? entries.map(merge) : (() => {
    const entry = entries[0];
    if (!entry) return current;
    const path = entry.relativePath.replace(/\\/g, '/');
    const index = current.findIndex((note) => note.relativePath.replace(/\\/g, '/') === path);
    if (index < 0) return [...current, merge(entry)];
    const merged = merge(entry);
    if (merged === current[index]) return current;
    const updated = [...current];
    updated[index] = merged;
    return updated;
  })();
  return next.length === current.length && next.every((note, index) => note === current[index]) ? current : next;
}
