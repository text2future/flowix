import { expect, it } from 'vitest';
import type { NoteEntry } from '@platform/tauri/client';
import { createTableDocument, type TableRecord } from './model';
import { applyTableView } from './view-records';

// A reproducible CPU-only baseline, not a desktop latency or release budget.
it.each([1000, 5000, 10000])('reports view filter and sort cost for %i records', (count) => {
  const document = createTableDocument();
  const records: TableRecord[] = Array.from({ length: count }, (_, i) => ({
    id: `record-${i}`, note_path: `note-${(i * 7919) % count}.md`, updated_at: '',
  }));
  const notes = new Map(records.map((record, i) => [record.note_path, {
    relativePath: record.note_path, title: `Note ${i}`, updatedAt: count - i,
    preview: '', thumbnail: null, tags: [], todos: [], agents: [], createdAt: 0,
    favorited: false, icon: null, colors: [],
    properties: { status: i % 2 ? 'keep' : 'skip', rank: (i * 7919) % count },
  } as NoteEntry]));
  const base = document.views.items[0];
  const filter = { all: [{ field: 'status', op: 'contains', value: 'keep' }], any: [] };
  const cases = {
    filter: { ...base, filter, sort: [] },
    sort: { ...base, sort: [{ field: 'rank', direction: 'asc' as const }] },
    filterAndSort: { ...base, filter, sort: [{ field: 'rank', direction: 'asc' as const }] },
    multiFieldTextSort: { ...base, sort: [
      { field: 'status', direction: 'asc' as const },
      { field: 'file_name', direction: 'desc' as const },
    ] },
  };
  const output: Record<string, { medianMs: number; p95Ms: number }> = {};
  for (const [name, view] of Object.entries(cases)) {
    const run = () => applyTableView(records, view, document.dataset.schema.fields,
      document.dataset.schema.primary_field_id, (record) => notes.get(record.note_path));
    expect(run()).toHaveLength(name === 'sort' || name === 'multiFieldTextSort' ? count : count / 2);
    for (let i = 0; i < 5; i++) run();
    const samples = Array.from({ length: 25 }, () => {
      const start = performance.now();
      run();
      return performance.now() - start;
    }).sort((a, b) => a - b);
    output[name] = { medianMs: Number(samples[12].toFixed(2)), p95Ms: Number(samples[23].toFixed(2)) };
  }
  console.info('TABLE_VIEW_CPU_BASELINE', count, JSON.stringify(output));
});
