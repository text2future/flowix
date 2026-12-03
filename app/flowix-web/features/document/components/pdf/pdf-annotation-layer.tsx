'use client';

import { useCallback, useRef, useState } from 'react';
import type { PdfAnnotationData, PdfAnnotationKind, NormalizedRect } from './pdf-annotations';
import { isRectSignificant, rectFromDrag } from './pdf-annotations';

interface Props {
  page: number;
  annotations: readonly PdfAnnotationData[];
  /** 当前绘制模式；null 表示只读（点击已有批注可选中）。 */
  tool: PdfAnnotationKind | null;
  color: string;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onCreate: (page: number, kind: PdfAnnotationKind, rect: NormalizedRect, text?: string) => void;
  onDelete: (id: string) => void;
}

interface DraftRect {
  start: { x: number; y: number };
  end: { x: number; y: number };
}

/** 覆盖在页面 canvas 上的批注层：显示已有批注，拖拽绘制新批注。 */
export function PdfAnnotationLayer({
  page, annotations, tool, color, selectedId, onSelect, onCreate, onDelete,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<DraftRect | null>(null);
  const [noteDraft, setNoteDraft] = useState<{ rect: NormalizedRect; text: string } | null>(null);

  const pointFromEvent = useCallback((event: React.PointerEvent): { x: number; y: number } => {
    const host = hostRef.current!;
    const bounds = host.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }, []);

  const onPointerDown = useCallback((event: React.PointerEvent) => {
    if (!tool) return;
    // 只读模式下让点击落到已有批注上；绘制模式下从空白处开始拖拽。
    if ((event.target as HTMLElement).closest('.flowix-pdf-annotation')) return;
    const point = pointFromEvent(event);
    setDraft({ start: point, end: point });
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }, [pointFromEvent, tool]);

  const onPointerMove = useCallback((event: React.PointerEvent) => {
    if (!draft) return;
    setDraft({ ...draft, end: pointFromEvent(event) });
  }, [draft, pointFromEvent]);

  const finishDraft = useCallback(() => {
    if (!draft || !tool || !hostRef.current) {
      setDraft(null);
      return;
    }
    const bounds = hostRef.current.getBoundingClientRect();
    const rect = rectFromDrag(draft.start, draft.end, { width: bounds.width, height: bounds.height });
    setDraft(null);
    if (!isRectSignificant(rect)) return;
    if (tool === 'note') {
      setNoteDraft({ rect, text: '' });
    } else {
      onCreate(page, tool, rect);
    }
  }, [draft, onCreate, page, tool]);

  const draftRect = draft && hostRef.current
    ? rectFromDrag(draft.start, draft.end, {
        width: hostRef.current.getBoundingClientRect().width,
        height: hostRef.current.getBoundingClientRect().height,
      })
    : null;

  return (
    <div
      ref={hostRef}
      className={`flowix-pdf-annotation-layer${tool ? ' flowix-pdf-annotation-layer--drawing' : ''}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={finishDraft}
      onPointerCancel={() => setDraft(null)}
    >
      {annotations.map(annotation => (
        <div
          key={annotation.id}
          className={`flowix-pdf-annotation flowix-pdf-annotation--${annotation.kind}${selectedId === annotation.id ? ' flowix-pdf-annotation--selected' : ''}`}
          style={{
            left: `${annotation.x * 100}%`,
            top: `${annotation.y * 100}%`,
            width: `${annotation.width * 100}%`,
            height: `${annotation.height * 100}%`,
            '--annotation-color': annotation.color,
          } as React.CSSProperties}
          onPointerDown={event => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onSelect(selectedId === annotation.id ? null : annotation.id);
          }}
          title={annotation.text || undefined}
        >
          {selectedId === annotation.id && (
            <button
              type="button"
              className="flowix-pdf-annotation__delete"
              aria-label="删除批注"
              onClick={(event) => {
                event.stopPropagation();
                onDelete(annotation.id);
              }}
            >
              ×
            </button>
          )}
        </div>
      ))}
      {draftRect && (
        <div
          className={`flowix-pdf-annotation flowix-pdf-annotation--draft flowix-pdf-annotation--${tool}`}
          style={{
            left: `${draftRect.x * 100}%`,
            top: `${draftRect.y * 100}%`,
            width: `${draftRect.width * 100}%`,
            height: `${draftRect.height * 100}%`,
            '--annotation-color': color,
          } as React.CSSProperties}
        />
      )}
      {noteDraft && (
        <div className="flowix-pdf-note-popover" style={{ left: `${noteDraft.rect.x * 100}%`, top: `${noteDraft.rect.y * 100}%` }}>
          <textarea
            autoFocus
            value={noteDraft.text}
            placeholder="写下批注…"
            onChange={event => setNoteDraft({ ...noteDraft, text: event.target.value })}
            onKeyDown={(event) => {
              if (event.key === 'Escape') setNoteDraft(null);
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                onCreate(page, 'note', noteDraft.rect, noteDraft.text);
                setNoteDraft(null);
              }
            }}
          />
          <div className="flowix-pdf-note-popover__actions">
            <button type="button" onClick={() => setNoteDraft(null)}>取消</button>
            <button type="button" onClick={() => {
              onCreate(page, 'note', noteDraft.rect, noteDraft.text);
              setNoteDraft(null);
            }}>保存</button>
          </div>
        </div>
      )}
    </div>
  );
}
