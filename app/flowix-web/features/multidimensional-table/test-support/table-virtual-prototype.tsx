import { useMemo, useRef, useState } from 'react';
import { useTableVirtualWindow } from '../use-table-virtual-window';

interface PrototypeRecord { id: string; cells: string[] }

/** Read-only comparison fixture. This is not used by editable product surfaces. */
export function TableVirtualPrototype({ records, columns, virtual = true, height = 400, estimate = 40, overscan = 10 }: {
  records: readonly PrototypeRecord[];
  columns: readonly string[];
  virtual?: boolean;
  height?: number;
  estimate?: number;
  overscan?: number;
}) {
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLTableSectionElement>(null);
  const ids = useMemo(() => records.map((record) => record.id), [records]);
  const window = useTableVirtualWindow({ ids, scrollRoot, bodyRef, enabled: virtual, estimateSize: estimate, overscan });
  const segments = virtual ? window.segments : records.map((record, index) => ({ type: 'row' as const, index, id: record.id }));
  return <div ref={setScrollRoot} data-testid="prototype-scroll" style={{ height, overflow: 'auto', overflowAnchor: 'none' }}>
    <table style={{ tableLayout: 'fixed', width: '100%', borderCollapse: 'collapse' }}>
      <thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
      <tbody ref={bodyRef}>
        {segments.map((segment) => segment.type === 'spacer'
          ? <tr key={segment.key} aria-hidden="true"><td colSpan={columns.length} style={{ height: segment.size, padding: 0, border: 0 }} /></tr>
          : <tr key={segment.id} data-index={segment.index} data-record-id={segment.id} ref={virtual ? window.measureElement : undefined}>
            {records[segment.index].cells.map((cell, index) => <td key={index}>{cell}</td>)}
          </tr>)}
      </tbody>
    </table>
  </div>;
}
