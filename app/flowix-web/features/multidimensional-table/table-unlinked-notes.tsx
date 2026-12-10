import type { NoteEntry } from '@platform/tauri/client';
import { useState } from 'react';
import type { MultidimensionalTableDocument, TableRecord } from './model';
import { tableNoteDirectory } from './table-note-directory';

const slash = (path: string) => path.replace(/\\/g, '/');

/** Candidates from the note index, not proof that a directory scan completed. */
export function findUnlinkedTableNotes(document: MultidimensionalTableDocument, records: TableRecord[], notes: NoteEntry[]): NoteEntry[] {
  const directory = `${tableNoteDirectory(document.collection.id)}/`;
  const linked = new Set(records.map((record) => slash(record.note_path)));
  for (const record of document.dataset.records.include) linked.add(slash(record.note_path));
  for (const record of document.dataset.records.exclude) linked.add(slash(record.note_path));
  return notes.filter((note) => {
    const path = slash(note.relativePath);
    return path.startsWith(directory) && !linked.has(path);
  });
}

function Candidate({ note, missing, disabled, onLink, onRelink }: { note: NoteEntry; missing: TableRecord[]; disabled: boolean; onLink: (note: NoteEntry) => void; onRelink: (note: NoteEntry, recordId: string) => void }) {
  const [recordId, setRecordId] = useState('');
  return <li className="flex flex-wrap items-center gap-2 py-1">
    <span className="min-w-0 flex-1 truncate" title={note.relativePath}>{note.title}</span>
    {missing.length > 0 && <select aria-label={`为 ${note.title} 选择失效关联`} value={recordId} onChange={(event) => setRecordId(event.target.value)} className="max-w-56 rounded border border-[var(--border)] bg-transparent p-1">
      <option value="">选择失效关联</option>
      {missing.map((record) => <option key={record.id} value={record.id}>{record.note_path}</option>)}
    </select>}
    {recordId ? <button type="button" disabled={disabled} onClick={() => onRelink(note, recordId)} className="shrink-0 rounded px-2 py-1 hover:bg-[var(--muted)] disabled:opacity-40">重新关联</button>
      : <button type="button" disabled={disabled} onClick={() => onLink(note)} className="shrink-0 rounded px-2 py-1 hover:bg-[var(--muted)] disabled:opacity-40">添加到表格</button>}
  </li>;
}

export function TableUnlinkedNotes({ notes, missing, disabled, onLink, onRelink }: { notes: NoteEntry[]; missing: TableRecord[]; disabled: boolean; onLink: (note: NoteEntry) => void; onRelink: (note: NoteEntry, recordId: string) => void }) {
  if (!notes.length) return null;
  return <details className="border-t border-[var(--border)] px-3 py-2 text-sm text-[var(--muted-foreground)]">
    <summary className="cursor-pointer">发现 {notes.length} 篇未关联的表格目录笔记</summary>
    <p className="my-2">以下笔记存在于笔记索引，但未列入当前表格。请确认后添加，或选择旧路径重新关联。</p>
    <ul className="max-h-48 overflow-auto">
      {notes.map((note) => <Candidate key={note.relativePath} note={note} missing={missing} disabled={disabled} onLink={onLink} onRelink={onRelink} />)}
    </ul>
  </details>;
}
