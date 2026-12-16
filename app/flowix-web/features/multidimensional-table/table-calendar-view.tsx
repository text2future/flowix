import { TableRecordTitle } from './table-record-title';

import { friendlyErrorMessage } from '@/lib/friendly-error-message';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { isMarkdownNoteDragResource,type NotebookNoteDragResource } from '@features/memo/public/drag-resource-api';
import type { DragPayload } from '@shared/drag-drop/drag-drop-coordinator';
import { registerDropTarget,suppressTextSelectionForDrag } from '@shared/drag-drop/drag-drop-coordinator';
import { DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuSeparator,DropdownMenuTrigger } from '@shared/ui/dropdown-menu';
import { Popover,PopoverContent,PopoverTrigger } from '@shared/ui/popover';
import { Check,ChevronDown,ChevronLeft,ChevronRight } from 'lucide-react';
import { useCallback,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type CSSProperties,type MouseEvent,type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { TableField,TableRecord } from './model';
import { useTableCardListWindow, type CardListWindowItem } from './use-table-card-list-window';

type ValueRenderer = (record: TableRecord, field: TableField) => string;
type MoveRecord = (recordId: string, fieldId: string, value: string) => void;

function calendarCardColorStyle(color?: string): CSSProperties | undefined {
  if (!color) return undefined;
  return {
    '--multidimensional-table-calendar-card-background': `color-mix(in oklch, ${color} 20%, transparent)`,
    '--multidimensional-table-calendar-card-hover-background': `color-mix(in oklch, ${color} 30%, transparent)`,
  } as CSSProperties;
}

interface CalendarRecordWindowItem extends CardListWindowItem {
  record: TableRecord;
}

function CalendarExpandedRecordList({ records, date, titleField, renderValue, noteColorForRecord, noteIconForRecord, canMoveRecords, draggingRecordId, onOpenRecord, onEditRecord, onCardPointerDown, onCardPointerMove, onCardPointerUp, onCardPointerCancel }: {
  records: TableRecord[];
  date: string;
  titleField: TableField;
  renderValue: ValueRenderer;
  noteColorForRecord?: (record: TableRecord) => string | undefined;
  noteIconForRecord?: (record: TableRecord) => string | null | undefined;
  canMoveRecords: boolean;
  draggingRecordId: string | null;
  onOpenRecord?: (recordId: string) => void;
  onEditRecord?: (recordId: string, anchorRect: DOMRect) => void;
  onCardPointerDown: (event: PointerEvent<HTMLElement>, record: TableRecord, sourceDate: string) => void;
  onCardPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onCardPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onCardPointerCancel: () => void;
}) {
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);
  const [manualPaging, setManualPaging] = useState(false);
  const [page, setPage] = useState(0);
  const pageSize = 20;
  const pageCount = Math.max(1, Math.ceil(records.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const items = useMemo<CalendarRecordWindowItem[]>(() => records.map((record) => ({
    id: record.id,
    recordId: record.id,
    record,
  })), [records]);
  const window = useTableCardListWindow({
    items,
    pageScrollRoot: null,
    pageScroll: false,
    estimateSize: 28,
    overscan: 4,
    retainedRecordId: draggingRecordId,
  });
  const contentRef = window.contentRef;
  const setLaneScrollRoot = window.setLaneScrollRoot;

  useLayoutEffect(() => {
    const viewport = contentRef.current?.closest<HTMLDivElement>('.popup-scroll-area__viewport') ?? null;
    setScrollRoot(viewport);
  }, [contentRef, records.length]);

  useLayoutEffect(() => {
    setLaneScrollRoot(scrollRoot);
  }, [scrollRoot, setLaneScrollRoot]);

  if (records.length === 0) {
    return <p className="px-0.5 py-1 text-xs text-[var(--muted-foreground)]">当天没有笔记</p>;
  }

  return <>
    <div className="flex items-center justify-end gap-2 pb-1 text-xs text-[var(--muted-foreground)]">
      {manualPaging && pageCount > 1 && <>
        <button type="button" disabled={currentPage === 0 || Boolean(draggingRecordId)} onClick={() => setPage(currentPage - 1)}>上一页</button>
        <span aria-live="polite">{currentPage + 1} / {pageCount}</span>
        <button type="button" disabled={currentPage >= pageCount - 1 || Boolean(draggingRecordId)} onClick={() => setPage(currentPage + 1)}>下一页</button>
      </>}
      <button type="button" aria-pressed={manualPaging} disabled={Boolean(draggingRecordId)} onClick={() => { setPage(0); setManualPaging((current) => !current); }}>
        {manualPaging ? '切换到自动窗口' : '切换到分页浏览'}
      </button>
    </div>
    <div ref={contentRef} className="relative w-full" style={manualPaging ? undefined : { height: window.totalHeight }}>
    {(manualPaging ? items.slice(currentPage * pageSize, (currentPage + 1) * pageSize).map((item, index) => ({ index: currentPage * pageSize + index, key: item.id, start: 0 })) : window.items).map((virtualItem) => {
      const item = window.itemAt(virtualItem.index);
      if (!item) return null;
      const { record } = item;
      return <div
        key={item.id}
        data-index={virtualItem.index}
        ref={manualPaging ? undefined : window.measureElement}
        className={manualPaging ? 'pb-1' : 'absolute left-0 right-0 top-0 pb-1'}
        style={manualPaging ? undefined : { transform: `translateY(${virtualItem.start - window.scrollMargin}px)` }}
      >
        <div data-calendar-record={record.id} role="button" tabIndex={0} onKeyDown={(event) => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault(); event.stopPropagation();
          if (onEditRecord) onEditRecord(record.id, event.currentTarget.getBoundingClientRect()); else onOpenRecord?.(record.id);
        }} onPointerDown={(event) => onCardPointerDown(event, record, date)} onPointerMove={onCardPointerMove} onPointerUp={onCardPointerUp} onPointerCancel={onCardPointerCancel} onClick={(event) => { if (canMoveRecords && event.detail !== 0) return; event.stopPropagation(); if (onEditRecord) onEditRecord(record.id, event.currentTarget.getBoundingClientRect()); else onOpenRecord?.(record.id); }} style={calendarCardColorStyle(noteColorForRecord?.(record))} className={`multidimensional-table__calendar-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand)] flex h-6 min-w-0 cursor-pointer items-center justify-between gap-1 overflow-hidden rounded-md border-0 px-1 py-0 text-[var(--brand)] ${canMoveRecords ? 'touch-none active:cursor-grabbing' : ''} ${draggingRecordId === record.id ? 'opacity-50' : ''}`} title={canMoveRecords ? renderValue(record, titleField) : '创建时间和更新时间不能通过拖动修改'}>
          <TableRecordTitle record={record} titleField={titleField} renderValue={renderValue} noteIconForRecord={noteIconForRecord} className="text-xs font-normal text-[var(--foreground)]" />
        </div>
      </div>;
    })}
  </div></>;
}

export function TableCalendarView({ cursor, onCursorChange, days, groups, positionedRecordId, dateFieldId, dateFieldLabel = '', dateFieldOptions = [], embeddedInEditor = false, onDateFieldChange, onCustomDateField, titleField, renderValue, dateValueForRecord, noteColorForRecord, noteIconForRecord, weekStart = 0, onWeekStartChange, onMoveRecord, onOpenRecord, onEditRecord, canMoveRecords = true, dateFieldReadOnly = !canMoveRecords, dateFieldReadOnlyReason = '当前日期字段为只读状态', onDoubleClickDate, addingNoteDate, dropNotebookId, onExternalNoteDrop, pageScroll = false }: {
  cursor: Date;
  onCursorChange: (date: Date) => void;
  days: Array<{ date: Date; iso: string; inMonth: boolean }>;
  groups: ReadonlyMap<string, TableRecord[]>;
  positionedRecordId?: string;
  dateFieldId: string;
  dateFieldLabel?: string;
  dateFieldOptions?: Array<{ id: string; label: string; readOnly?: boolean }>;
  embeddedInEditor?: boolean;
  pageScroll?: boolean;
  onDateFieldChange?: (fieldId: string) => void | Promise<void>;
  onCustomDateField?: () => void;
  titleField: TableField;
  renderValue: ValueRenderer;
  dateValueForRecord?: (record: TableRecord) => unknown;
  noteColorForRecord?: (record: TableRecord) => string | undefined;
  noteIconForRecord?: (record: TableRecord) => string | null | undefined;
  weekStart?: 0 | 1;
  onWeekStartChange?: (weekStart: 0 | 1) => void | Promise<void>;
  onMoveRecord: MoveRecord;
  onOpenRecord?: (recordId: string) => void;
  onEditRecord?: (recordId: string, anchorRect: DOMRect) => void;
  canMoveRecords?: boolean;
  dateFieldReadOnly?: boolean;
  dateFieldReadOnlyReason?: string;
  onDoubleClickDate?: (date: string, anchorRect: DOMRect) => void;
  addingNoteDate?: string | null;
  dropNotebookId?: string | null;
  onExternalNoteDrop?: (notes: NotebookNoteDragResource[], date: string) => void | Promise<void>;
}) {
  const { t } = useI18n();
  const [weekStartMenuOpen, setWeekStartMenuOpen] = useState(false);
  const weekdayLabels = weekStart === 1
    ? ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日']
    : ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const today = new Date();
  const todayIso = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  const previewLimit = days.length >= 42 ? 1 : days.length >= 35 ? 2 : 3;
  const [draggingRecord, setDraggingRecord] = useState<TableRecord | null>(null);
  const [dropDate, setDropDate] = useState<string | null>(null);
  const [externalDropPreview, setExternalDropPreview] = useState<{ date: string; label: string } | null>(null);
  const calendarTargetId = useId();
  const externalDropConfigRef = useRef({ dropNotebookId, canMoveRecords, onExternalNoteDrop, dateFieldReadOnlyReason });
  externalDropConfigRef.current = { dropNotebookId, canMoveRecords, onExternalNoteDrop, dateFieldReadOnlyReason };
  const calendarRef = useRef<HTMLDivElement | null>(null);
  const floatingCardRef = useRef<HTMLDivElement | null>(null);
  const pointerPositionRef = useRef({ x: 0, y: 0 });
  const selectionReleaseRef = useRef<(() => void) | null>(null);
  const pointerDragRef = useRef<{ pointerId: number; record: TableRecord; sourceDate: string; startX: number; startY: number; active: boolean } | null>(null);
  useEffect(() => () => {
    selectionReleaseRef.current?.();
    selectionReleaseRef.current = null;
  }, []);

  const onCellDoubleClick = (event: MouseEvent<HTMLDivElement>, date: string) => {
    const interactiveTarget = (event.target as HTMLElement).closest('[data-calendar-record], button, a, input, textarea, [contenteditable="true"]');
    // An embedded calendar has an editable editor ancestor outside the cell.
    // Only controls inside this cell should suppress its date action.
    if (interactiveTarget && event.currentTarget.contains(interactiveTarget)) return;
    onDoubleClickDate?.(date, event.currentTarget.getBoundingClientRect());
  };

  const dateAt = useCallback((x: number, y: number): string | null => {
    const cell = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-calendar-date]');
    return cell && calendarRef.current?.contains(cell) ? cell.dataset.calendarDate ?? null : null;
  }, []);

  useEffect(() => {
    const noteResources = (payload: DragPayload<unknown>) => payload.items.filter(isMarkdownNoteDragResource);
    return registerDropTarget<unknown, string>({
      id: `calendar:${calendarTargetId}`,
      priority: 100,
      hitTest: (point) => dateAt(point.x, point.y),
      locationKey: (date) => date,
      evaluate: (payload) => {
        const config = externalDropConfigRef.current;
        const notes = noteResources(payload);
        if (notes.length !== payload.items.length || notes.length === 0) {
          return { accepted: false, reason: 'unsupported-resource' };
        }
        if (!config.dropNotebookId || notes.some((note) => note.notebookId !== config.dropNotebookId)) {
          return { accepted: false, reason: 'wrong-notebook' };
        }
        if (!config.canMoveRecords) return { accepted: false, reason: 'read-only' };
        if (!config.onExternalNoteDrop) return { accepted: false, reason: 'unavailable' };
        return { accepted: true };
      },
      onPreview: (preview) => {
        if (!preview?.decision.accepted) {
          setExternalDropPreview(null);
          return;
        }
        const notes = noteResources(preview.payload);
        const next = {
          date: preview.location,
          label: notes.length === 1 ? notes[0].title : `${notes.length} 篇笔记`,
        };
        setExternalDropPreview((current) => current?.date === next.date && current?.label === next.label ? current : next);
      },
      onDrop: (payload, date) => externalDropConfigRef.current.onExternalNoteDrop?.(noteResources(payload), date),
      onReject: (_payload, _date, reason) => {
        const config = externalDropConfigRef.current;
        if (reason === 'unsupported-resource' || reason === 'wrong-notebook') {
          toast.warning(t('memo.fileTree.calendarDropUnsupported'));
        } else if (reason === 'read-only') {
          toast.warning(config.dateFieldReadOnlyReason || '当前日期字段只读，无法加入日历');
        } else if (reason === 'unavailable') {
          toast.warning(t('memo.fileTree.calendarDropUnsupported'));
        }
      },
      onError: (error) => toast.error(friendlyErrorMessage(error, t, 'errors.friendly.tableLink')),
    });
  }, [calendarTargetId, dateAt, t]);

  const resetDrag = () => {
    pointerDragRef.current = null;
    setDraggingRecord(null);
    setDropDate(null);
    selectionReleaseRef.current?.();
    selectionReleaseRef.current = null;
  };

  const onCardPointerDown = (event: PointerEvent<HTMLElement>, record: TableRecord, sourceDate: string) => {
    if (!canMoveRecords || event.button !== 0) return;
    event.preventDefault();
    pointerDragRef.current = { pointerId: event.pointerId, record, sourceDate, startX: event.clientX, startY: event.clientY, active: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onCardPointerMove = (event: PointerEvent<HTMLElement>) => {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    pointerPositionRef.current = { x: event.clientX, y: event.clientY };
    if (floatingCardRef.current) {
      floatingCardRef.current.style.left = `${event.clientX + 14}px`;
      floatingCardRef.current.style.top = `${event.clientY + 14}px`;
    }
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
      drag.active = true;
      selectionReleaseRef.current = suppressTextSelectionForDrag();
      setDraggingRecord(drag.record);
    }
    const target = dateAt(event.clientX, event.clientY);
    setDropDate(target && target !== drag.sourceDate ? target : null);
  };

  const onCardPointerUp = (event: PointerEvent<HTMLElement>) => {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.active) {
      const target = dateAt(event.clientX, event.clientY);
      if (target && target !== drag.sourceDate) {
        const original = dateValueForRecord?.(drag.record);
        const time = typeof original === 'string' ? /^\d{4}-\d{2}-\d{2}([T ].*)$/.exec(original)?.[1] ?? '' : '';
        onMoveRecord(drag.record.id, dateFieldId, `${target}${time}`);
      }
    } else {
      if (onEditRecord) onEditRecord(drag.record.id, event.currentTarget.getBoundingClientRect());
      else onOpenRecord?.(drag.record.id);
    }
    resetDrag();
  };

  return <div ref={calendarRef} className={`multidimensional-table__calendar mx-0 flex min-h-0 flex-1 flex-col pt-0 ${pageScroll ? 'px-12' : embeddedInEditor ? '' : 'px-4'}`}>
    <header className="flex shrink-0 items-center justify-between pb-1">
      <div className="flex min-w-0 items-center gap-2">
          <DropdownMenu onOpenChange={(open) => { if (!open) setWeekStartMenuOpen(false); }}>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label="更多日历选项" title="更多" className="flex h-7 items-center gap-1 rounded-md text-sm font-semibold text-[var(--foreground)]">
                <span>{cursor.toLocaleDateString(undefined, { year: 'numeric', month: 'long' })}</span>
                <ChevronDown className="h-3.5 w-3.5 text-[var(--muted-foreground)]" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent scrollerClassName="space-y-0.5" align="start" side="bottom" sideOffset={4} className="w-[168px] rounded-xl border-[var(--border-popup)] p-1 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]">
              <div className="relative">
                <button type="button" aria-expanded={weekStartMenuOpen} disabled={!onWeekStartChange} onClick={() => setWeekStartMenuOpen((open) => !open)} className="flex h-8 w-full items-center justify-between rounded-lg px-2 text-left text-sm text-[var(--foreground)] hover:bg-[var(--hover-bg)] disabled:opacity-50">
                  周开始<ChevronRight className="h-3.5 w-3.5 text-[var(--muted-foreground)]" aria-hidden="true" />
                </button>
                {weekStartMenuOpen && <div className="absolute right-full top-0 z-[151] mr-1 w-[120px] rounded-xl border border-[var(--border-popup)] bg-[var(--card)] p-1 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]">
                  <DropdownMenuItem disabled={!onWeekStartChange} onClick={() => { void onWeekStartChange?.(1); }} className="!h-8 rounded-lg px-2 py-0 hover:bg-[var(--hover-bg)]">
                    周一{weekStart === 1 && <Check className="ml-auto h-3.5 w-3.5" aria-hidden="true" />}
                  </DropdownMenuItem>
                  <DropdownMenuItem disabled={!onWeekStartChange} onClick={() => { void onWeekStartChange?.(0); }} className="!h-8 rounded-lg px-2 py-0 hover:bg-[var(--hover-bg)]">
                    周日{weekStart === 0 && <Check className="ml-auto h-3.5 w-3.5" aria-hidden="true" />}
                  </DropdownMenuItem>
                </div>}
              </div>
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button type="button" aria-label="选择日期字段" title={dateFieldLabel} disabled={!onDateFieldChange} className="flex h-7 max-w-48 items-center gap-1 rounded-md px-1 text-sm font-medium text-[var(--muted-foreground)] hover:bg-transparent hover:text-[var(--foreground)] data-[state=open]:bg-transparent disabled:cursor-default disabled:hover:bg-transparent">
                <span className="truncate">{dateFieldLabel}</span>
                {dateFieldReadOnly && <span title={dateFieldReadOnlyReason} className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--muted)] px-1 py-0 text-xs leading-4 font-normal text-[var(--muted-foreground)]">只读</span>}
                <ChevronDown className="h-3 w-3 shrink-0" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" side="bottom" sideOffset={4} className="max-h-72 w-48 rounded-xl border-[var(--border-popup)] p-1 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]">
              {dateFieldOptions.map((field) => <DropdownMenuItem key={field.id} onClick={() => { if (field.id !== dateFieldId) void onDateFieldChange?.(field.id); }} className="!h-8 justify-start gap-1 rounded-lg px-2 py-0 text-left hover:bg-[var(--hover-bg)]">
                <span className="min-w-0 truncate">{field.label}</span>
                {field.readOnly && <span title="创建时间和更新时间由系统维护，不能通过拖动修改" className="shrink-0 rounded-md border border-[var(--border)] bg-[var(--muted)] px-1 py-0 text-xs leading-4 font-normal text-[var(--muted-foreground)]">只读</span>}
                {field.id === dateFieldId && <Check className="ml-auto h-3.5 w-3.5" aria-hidden="true" />}
              </DropdownMenuItem>)}
              {onCustomDateField && <>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={onCustomDateField} className="!h-8 justify-start rounded-lg px-2 py-0 text-left text-[var(--brand)] hover:bg-[var(--hover-bg)]">自定义日期字段</DropdownMenuItem>
              </>}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" aria-label="上个月" onClick={() => onCursorChange(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))} className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]">
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => onCursorChange(new Date())} className="h-7 px-2 text-sm text-[var(--muted-foreground)] hover:text-[var(--foreground)]">今天</button>
          <button type="button" aria-label="下个月" onClick={() => onCursorChange(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))} className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]">
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
    </header>
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-y border-[var(--border)] shadow-none">
      <div className="grid grid-cols-7 border-b border-[var(--border)] text-center text-sm text-[var(--muted-foreground)]">{weekdayLabels.map((day, index) => <div key={`${day}-${index}`} className="border-r border-[var(--border)] py-2 last:border-r-0">{day}</div>)}</div>
      <div className="grid min-h-0 flex-1 grid-cols-7" style={{ gridTemplateRows: `repeat(${days.length / 7}, minmax(var(--multidimensional-table-calendar-day-row-min-height, 0px), 1fr))` }}>
        {days.map(({ date, iso, inMonth }, index) => {
          const lastColumn = index % 7 === 6;
          const lastRow = index >= days.length - 7;
          const isWeekend = date.getDay() === 0 || date.getDay() === 6;
          const isToday = iso === todayIso;
          const cellBorders = `${lastRow ? '' : 'border-b'} ${lastColumn ? '' : 'border-r'} border-[var(--border)]`;
          const records = groups.get(iso) ?? [];
          const positionedIndex = positionedRecordId ? records.findIndex((record) => record.id === positionedRecordId) : -1;
          const previewRecords = positionedIndex >= previewLimit
            ? [...records.slice(0, previewLimit - 1), records[positionedIndex]]
            : records.slice(0, previewLimit);
          const hasHiddenRecords = records.length > previewLimit;
          return <Popover key={iso} cellPopup>
            <div data-flowix-cell-anchor data-calendar-date={iso} data-calendar-drop-target={dropDate === iso || externalDropPreview?.date === iso ? 'true' : undefined} onDoubleClick={(event) => onCellDoubleClick(event, iso)} style={dropDate === iso || externalDropPreview?.date === iso ? { backgroundColor: 'var(--multidimensional-table-calendar-drop-bg)' } : addingNoteDate === iso ? { backgroundColor: 'var(--multidimensional-table-calendar-active-bg)' } : isToday ? { backgroundColor: 'var(--multidimensional-table-calendar-today-bg)' } : isWeekend ? { backgroundColor: 'var(--multidimensional-table-calendar-weekend-bg)' } : undefined} className={`relative flex h-full min-h-0 w-full flex-col overflow-hidden p-1.5 text-left ${cellBorders} ${inMonth ? '' : 'text-[var(--muted-foreground)]'} ${dropDate === iso || externalDropPreview?.date === iso ? 'multidimensional-table__calendar-drop-target' : ''}`}>
                <div className={`absolute left-1.5 top-1.5 text-sm ${inMonth ? '' : 'opacity-50'}`}>{date.getDate()}</div>
                <div className="mt-6 flex min-h-0 flex-col gap-1 overflow-hidden">
              {externalDropPreview?.date === iso && <div aria-hidden="true" className="multidimensional-table__calendar-card pointer-events-none flex h-6 items-center overflow-hidden rounded-md border-0 px-1 py-0 opacity-70">
                <span className="min-w-0 truncate text-xs text-[var(--foreground)]">{externalDropPreview.label}</span>
              </div>}
              {dropDate === iso && draggingRecord && <div aria-hidden="true" style={calendarCardColorStyle(noteColorForRecord?.(draggingRecord))} className="multidimensional-table__calendar-card pointer-events-none flex h-6 items-center overflow-hidden rounded-md border-0 px-1 py-0 opacity-50">
                <TableRecordTitle record={draggingRecord} titleField={titleField} renderValue={renderValue} noteIconForRecord={noteIconForRecord} className="text-xs text-[var(--foreground)]" />
              </div>}
              {previewRecords.map((record) => {
                return <div key={record.id} data-calendar-record={record.id} role="button" tabIndex={0} onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault(); event.stopPropagation();
                  if (onEditRecord) onEditRecord(record.id, event.currentTarget.getBoundingClientRect()); else onOpenRecord?.(record.id);
                }} onPointerDown={(event) => onCardPointerDown(event, record, iso)} onPointerMove={onCardPointerMove} onPointerUp={onCardPointerUp} onPointerCancel={resetDrag} onClick={(event) => { if (canMoveRecords && event.detail !== 0) return; event.stopPropagation(); if (onEditRecord) onEditRecord(record.id, event.currentTarget.getBoundingClientRect()); else onOpenRecord?.(record.id); }} style={calendarCardColorStyle(noteColorForRecord?.(record))} className={`multidimensional-table__calendar-card focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand)] flex h-6 cursor-pointer items-center justify-between gap-2 overflow-hidden rounded-md border-0 px-1 py-0 text-[var(--brand)] ${canMoveRecords ? 'touch-none active:cursor-grabbing' : ''} ${draggingRecord?.id === record.id ? 'opacity-50' : ''}`} title={canMoveRecords ? renderValue(record, titleField) : '创建时间和更新时间不能通过拖动修改'}>
                  <TableRecordTitle record={record} titleField={titleField} renderValue={renderValue} noteIconForRecord={noteIconForRecord} className="text-xs font-normal text-[var(--foreground)]" />
                </div>;
              })}
              {hasHiddenRecords && <PopoverTrigger asChild anchorToCell>
                <button type="button" aria-label={`${date.toLocaleDateString()}，查看全部 ${records.length} 条笔记`} className="h-5 w-full shrink-0 truncate rounded bg-transparent px-1 text-right text-xs leading-5 text-[var(--muted-foreground)] hover:bg-transparent hover:text-[var(--foreground)] active:bg-transparent data-[state=open]:bg-transparent">+ {records.length - previewLimit}</button>
              </PopoverTrigger>}
                </div>
            </div>
            <PopoverContent scrollable align="start" side="bottom" sideOffset={0} matchAnchorWidth={1.6} matchAnchorHeight className={`max-h-[min(60vh,360px)] max-w-[calc(100vw-16px)] p-1.5 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)] ${draggingRecord ? 'pointer-events-none' : ''}`}>
              <CalendarExpandedRecordList
                records={records}
                date={iso}
                titleField={titleField}
                renderValue={renderValue}
                noteColorForRecord={noteColorForRecord}
                noteIconForRecord={noteIconForRecord}
                canMoveRecords={canMoveRecords}
                draggingRecordId={draggingRecord?.id ?? null}
                onOpenRecord={onOpenRecord}
                onEditRecord={onEditRecord}
                onCardPointerDown={onCardPointerDown}
                onCardPointerMove={onCardPointerMove}
                onCardPointerUp={onCardPointerUp}
                onCardPointerCancel={resetDrag}
              />
            </PopoverContent>
          </Popover>;
        })}
      </div>
    </div>
    {draggingRecord && typeof document !== 'undefined' && createPortal(
      <div ref={floatingCardRef} data-calendar-floating-preview aria-hidden="true" className="multidimensional-table__calendar-card pointer-events-none fixed z-[1000] flex h-6 w-[220px] items-center justify-between gap-2 overflow-hidden rounded-md border-0 px-1 py-0 shadow-lg" style={{ ...calendarCardColorStyle(noteColorForRecord?.(draggingRecord)), left: pointerPositionRef.current.x + 14, top: pointerPositionRef.current.y + 14 }}>
        <TableRecordTitle record={draggingRecord} titleField={titleField} renderValue={renderValue} noteIconForRecord={noteIconForRecord} className="text-xs text-[var(--foreground)]" />
      </div>, document.body)}
  </div>;
}
