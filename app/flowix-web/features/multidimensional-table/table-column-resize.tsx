import { useRef, useState, type CSSProperties } from 'react';

export function TableColumnResize({ label, width, disabled, onPreview, onCommit, style, overlay = false }: {
  label: string; width: number; disabled: boolean;
  onPreview: (width: number | null) => void; onCommit: (width: number | null) => void;
  style?: CSSProperties; overlay?: boolean;
}) {
  const drag = useRef<{ pointerId: number; startX: number; width: number; current: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  return <button type="button" aria-label={`调整${label}列宽`} title="拖动调整列宽，双击恢复自动宽度" disabled={disabled}
    aria-hidden={overlay || undefined} tabIndex={overlay ? -1 : undefined} style={style}
    className={`multidimensional-table__column-resize${overlay ? ' multidimensional-table__column-resize--overlay' : ''}`} data-dragging={dragging || undefined}
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      event.preventDefault(); event.stopPropagation();
      drag.current = { pointerId: event.pointerId, startX: event.clientX, width, current: width };
      event.currentTarget.setPointerCapture(event.pointerId);
      setDragging(true);
    }}
    onPointerMove={(event) => {
      if (drag.current?.pointerId !== event.pointerId) return;
      event.stopPropagation();
      drag.current.current = Math.round(Math.min(1200, Math.max(80, drag.current.width + event.clientX - drag.current.startX)));
      onPreview(drag.current.current);
    }}
    onPointerUp={(event) => {
      if (drag.current?.pointerId !== event.pointerId) return;
      event.stopPropagation();
      const next = drag.current.current;
      const changed = next !== drag.current.width;
      drag.current = null; setDragging(false);
      if (changed) onCommit(next); else onPreview(null);
    }}
    onPointerCancel={() => { drag.current = null; setDragging(false); onPreview(null); }}
    onLostPointerCapture={() => { if (drag.current) { drag.current = null; setDragging(false); onPreview(null); } }}
    onKeyDown={(event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault(); event.stopPropagation();
      onCommit(Math.min(1200, Math.max(80, Math.round(width + (event.key === 'ArrowRight' ? 10 : -10)))));
    }}
    onClick={(event) => event.stopPropagation()}
    onDoubleClick={(event) => { event.preventDefault(); event.stopPropagation(); onCommit(null); }} />;
}
