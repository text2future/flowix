import { TableRecordTitle } from './table-record-title';

import { friendlyErrorMessage } from '@/lib/friendly-error-message';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { isMarkdownNoteDragResource,type NotebookNoteDragResource } from '@features/memo/public/drag-resource-api';
import { ArrowSquareOutIcon,DotsThreeVerticalIcon,PencilSimpleIcon,TrashIcon } from '@phosphor-icons/react';
import type { DropPreview } from '@shared/drag-drop/drag-drop-coordinator';
import { beginDragSession,cancelDragSession,endDragSession,moveDragSession,registerDropTarget,suppressTextSelectionForDrag } from '@shared/drag-drop/drag-drop-coordinator';
import { Button } from '@shared/ui/button';
import { Dialog,DialogContent,DialogHeader,DialogTitle } from '@shared/ui/dialog';
import { DialogFooter } from '@shared/ui/dialog-footer';
import { DropdownMenu,DropdownMenuContent,DropdownMenuItem,DropdownMenuTrigger } from '@shared/ui/dropdown-menu';
import { Input } from '@shared/ui/input';
import { ChevronLeft,ChevronRight,LoaderCircle,Plus } from 'lucide-react';
import { useCallback,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type PointerEvent,type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { TableField,TableRecord } from './model';
import { KANBAN_UNASSIGNED_GROUP_ID } from './view-index';
import { useRecordRevealScroll } from './use-record-reveal-scroll';
import { useTableCardListWindow, type CardListWindowInsertion, type CardListWindowItem } from './use-table-card-list-window';

type ValueRenderer = (record: TableRecord, field: TableField) => string;
type DropKanbanRecord = (recordId: string, groupId: string, beforeRecordId: string | null) => void | Promise<void>;
interface KanbanRecordDragResource { kind: 'kanban-record'; recordId: string }
type KanbanDragItem = NotebookNoteDragResource | KanbanRecordDragResource;
interface KanbanDropLocation { groupId: string; beforeRecordId: string | null }
interface KanbanCardEntry extends CardListWindowItem {
  kind: 'record' | 'internal-preview' | 'external-preview';
  record?: TableRecord;
  label?: string;
}

const EMPTY_KANBAN_OPTIONS: NonNullable<TableField['options']> = [];
const EMPTY_KANBAN_ITEMS: readonly KanbanCardEntry[] = [];
const EMPTY_CARD_INSERTIONS: readonly CardListWindowInsertion<KanbanCardEntry>[] = [];

function KanbanLaneContent({ items, insertions, pageScroll, pageScrollRoot, retainedRecordId, revealRecordId, onRecordRevealed, emptyState, renderItem }: {
  items: readonly KanbanCardEntry[];
  insertions: readonly CardListWindowInsertion<KanbanCardEntry>[];
  pageScroll: boolean;
  pageScrollRoot: HTMLDivElement | null;
  retainedRecordId: string | null;
  revealRecordId?: string;
  onRecordRevealed?: () => void;
  emptyState?: ReactNode;
  renderItem: (item: KanbanCardEntry) => ReactNode;
}) {
  const window = useTableCardListWindow({
    items, insertions, pageScrollRoot, pageScroll, retainedRecordId: revealRecordId ?? retainedRecordId,
  });
  const scrollToNewNote = useRecordRevealScroll(revealRecordId);
  const [manualPaging, setManualPaging] = useState(false);
  const [page, setPage] = useState(0);
  const pageSize = 20;
  const pageCount = Math.max(1, Math.ceil(window.count / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const displayed = manualPaging
    ? Array.from({ length: Math.min(pageSize, window.count - currentPage * pageSize) }, (_, index) => ({ index: currentPage * pageSize + index, start: 0 }))
    : window.items;
  useLayoutEffect(() => {
    if (!revealRecordId) return;
    if (manualPaging && window.retainedIndex >= 0) {
      const targetPage = Math.floor(window.retainedIndex / pageSize);
      if (targetPage !== currentPage) {
        setPage(targetPage);
        return;
      }
    }
    const card = Array.from(window.contentRef.current?.querySelectorAll<HTMLElement>('[data-kanban-record]') ?? [])
      .find((element) => element.dataset.kanbanRecord === revealRecordId);
    if (!card) return;
    scrollToNewNote(card, onRecordRevealed);
  }, [currentPage, manualPaging, onRecordRevealed, revealRecordId, scrollToNewNote, window.contentRef, window.items, window.retainedIndex]);
  return <div ref={window.setLaneScrollRoot} className="multidimensional-table__kanban-lane-content min-h-0 overflow-y-auto flex flex-col px-2.5 pt-[5px] pb-4">
    {window.count > 0 && <div className="flex flex-wrap justify-end gap-2 pb-1 text-xs text-[var(--muted-foreground)]">
      {manualPaging && pageCount > 1 && <>
        <button type="button" disabled={currentPage === 0 || Boolean(retainedRecordId)} onClick={() => setPage(currentPage - 1)}>上一页</button>
        <span aria-live="polite">{currentPage + 1} / {pageCount}</span>
        <button type="button" disabled={currentPage >= pageCount - 1 || Boolean(retainedRecordId)} onClick={() => setPage(currentPage + 1)}>下一页</button>
      </>}
      <button type="button" aria-pressed={manualPaging} disabled={Boolean(retainedRecordId)} onClick={() => { setPage(0); setManualPaging((current) => !current); }}>{manualPaging ? '自动窗口' : '分页浏览'}</button>
    </div>}
    {window.count > 0 ? <div ref={window.contentRef} className="relative w-full" style={manualPaging ? undefined : { height: window.totalHeight }}>
      {displayed.map((virtualItem) => {
        const item = window.itemAt(virtualItem.index);
        if (!item) return null;
        return <div
          key={item.id}
          data-index={virtualItem.index}
          ref={manualPaging ? undefined : window.measureElement}
          className={manualPaging ? 'pb-2' : 'absolute left-0 right-0 top-0 pb-2'}
          style={manualPaging ? undefined : { transform: `translateY(${virtualItem.start - window.scrollMargin}px)` }}
        >{renderItem(item)}</div>;
      })}
    </div> : emptyState}
  </div>;
}

function isKanbanRecordDragResource(item: unknown): item is KanbanRecordDragResource {
  if (!item || typeof item !== 'object') return false;
  const resource = item as Partial<KanbanRecordDragResource>;
  return resource.kind === 'kanban-record' && typeof resource.recordId === 'string';
}

function recordEntry(record: TableRecord): KanbanCardEntry {
  return { id: record.id, recordId: record.id, kind: 'record', record };
}

export function TableKanbanView({ groupField, titleField, records, groups, renderValue, recordStatus, noteIconForRecord, onDropRecord, onExternalNoteDrop, dropNotebookId, canDropExternal = false, onReorderLane, onAddTask, onAddLane, onOpenRecord, onRenameRecord, onDeleteRecord, canAddTask = true, canAddLane = true, embeddedInEditor = false, pageScroll = false, pageScrollRoot = null, revealRecordId, onRecordRevealed }: {
  revealRecordId?: string;
  onRecordRevealed?: () => void;
  groupField: TableField;
  titleField: TableField;
  records?: TableRecord[];
  groups: ReadonlyMap<string, TableRecord[]>;
  renderValue: ValueRenderer;
  recordStatus?: (record: TableRecord) => 'draft' | 'linked' | 'unknown' | 'missing';
  noteIconForRecord?: (record: TableRecord) => string | null | undefined;
  onDropRecord: DropKanbanRecord;
  onExternalNoteDrop?: (notes: NotebookNoteDragResource[], groupId: string, beforeRecordId: string | null) => void | Promise<void>;
  dropNotebookId?: string | null;
  canDropExternal?: boolean;
  onReorderLane: (sourceOptionId: string, targetOptionId: string, insertAfter: boolean) => void;
  onAddTask?: (groupId: string) => void;
  onAddLane?: () => void;
  onOpenRecord?: (recordId: string) => void;
  onRenameRecord?: (recordId: string, title: string) => void | Promise<void>;
  onDeleteRecord?: (recordId: string) => void;
  canAddTask?: boolean;
  canAddLane?: boolean;
  embeddedInEditor?: boolean;
  pageScroll?: boolean;
  pageScrollRoot?: HTMLDivElement | null;
}) {
  const { t } = useI18n();
  const [draggingRecordId, setDraggingRecordId] = useState<string | null>(null);
  const [editingRecord, setEditingRecord] = useState<TableRecord | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [dropTarget, setDropTarget] = useState<{ groupId: string; beforeRecordId: string | null } | null>(null);
  const [draggingLaneId, setDraggingLaneId] = useState<string | null>(null);
  const [laneDropTarget, setLaneDropTarget] = useState<{ optionId: string; insertAfter: boolean } | null>(null);
  const [unassignedCollapsed, setUnassignedCollapsed] = useState(false);
  const [externalDropPreview, setExternalDropPreview] = useState<{ groupId: string; beforeRecordId: string | null; label: string } | null>(null);
  const kanbanBoardRef = useRef<HTMLDivElement | null>(null);
  const lanePointerDragRef = useRef<{ pointerId: number; optionId: string; startX: number; startY: number; active: boolean } | null>(null);
  const laneSelectionReleaseRef = useRef<(() => void) | null>(null);
  const pointerDragRef = useRef<{ pointerId: number; recordId: string; sessionId: string; startX: number; startY: number; active: boolean } | null>(null);
  useEffect(() => () => {
    const drag = pointerDragRef.current;
    if (drag?.active) cancelDragSession(drag.sessionId);
    laneSelectionReleaseRef.current?.();
    laneSelectionReleaseRef.current = null;
  }, []);
  const pointerPositionRef = useRef({ x: 0, y: 0 });
  const floatingCardRef = useRef<HTMLElement | null>(null);
  const kanbanTargetId = useId();
  const externalDropConfigRef = useRef({ groupField, dropNotebookId, canDropExternal, onExternalNoteDrop, onDropRecord });
  externalDropConfigRef.current = { groupField, dropNotebookId, canDropExternal, onExternalNoteDrop, onDropRecord };
  const laneOptions = groupField.options ?? EMPTY_KANBAN_OPTIONS;
  const allRecords = useMemo(() => records ?? [...new Map([...groups.values()].flat().map((record) => [record.id, record])).values()], [groups, records]);
  const assignedRecordIds = useMemo(() => new Set(laneOptions.flatMap((option) => groups.get(option.id) ?? []).map((record) => record.id)), [groups, laneOptions]);
  const unassignedRecords = useMemo(() => allRecords.filter((record) => !assignedRecordIds.has(record.id)), [allRecords, assignedRecordIds]);
  const revealUnassigned = Boolean(revealRecordId && unassignedRecords.some((record) => record.id === revealRecordId));
  useLayoutEffect(() => {
    if (revealUnassigned) setUnassignedCollapsed(false);
  }, [revealUnassigned]);
  const unassignedItems = useMemo(() => unassignedRecords.map(recordEntry), [unassignedRecords]);
  const unassignedIndexes = useMemo(() => {
    const indexes = new Map<string, number>();
    unassignedItems.forEach((item, index) => indexes.set(item.recordId!, index));
    return indexes;
  }, [unassignedItems]);
  const laneItemsById = useMemo(() => {
    const itemsById = new Map<string, KanbanCardEntry[]>();
    for (const option of laneOptions) itemsById.set(option.id, (groups.get(option.id) ?? []).map(recordEntry));
    return itemsById;
  }, [groups, laneOptions]);
  const laneIndexesById = useMemo(() => {
    const indexesById = new Map<string, Map<string, number>>();
    for (const [id, items] of laneItemsById) {
      const indexes = new Map<string, number>();
      items.forEach((item, index) => indexes.set(item.recordId!, index));
      indexesById.set(id, indexes);
    }
    return indexesById;
  }, [laneItemsById]);
  const draggedRecord = useMemo(() => draggingRecordId
    ? allRecords.find((record) => record.id === draggingRecordId) ?? null
    : null, [allRecords, draggingRecordId]);
  const showInsertionPreview = Boolean(draggedRecord && dropTarget);
  const renderRecordCard = (record: TableRecord) => {
    const status = recordStatus?.(record);
    const title = renderValue(record, titleField);
    const displayTitle = status === 'missing' ? title.replace(/^未找到笔记\s*/, '') : title;
    return <article key={record.id} data-kanban-record={record.id} onPointerDown={(event) => {
      if ((event.target as HTMLElement).closest('button')) return;
      onCardPointerDown(event, record.id);
    }} className={`multidimensional-table__kanban-card relative cursor-default select-none touch-none rounded-lg border border-[var(--border)] px-2 py-2 active:cursor-grabbing ${draggingRecordId === record.id ? 'opacity-50' : ''}`}>
      <div className="flex min-w-0 items-center gap-2">
        <div className={`min-w-0 flex-1 text-sm font-medium leading-5 ${(onRenameRecord || onDeleteRecord) ? 'pr-7' : ''} ${status === 'missing' ? 'text-[var(--muted-foreground)]' : 'text-[var(--foreground)]'}`}>
          {status === 'missing' && <span className="mr-1">未找到</span>}
          <TableRecordTitle record={record} titleField={titleField} renderValue={renderValue} noteIconForRecord={noteIconForRecord} label={displayTitle} titleClassName="min-w-0 break-words" />
          {onOpenRecord && (status === 'linked' || status === 'missing') && <button type="button" onPointerDown={(event) => event.stopPropagation()} onClick={() => onOpenRecord(record.id)} aria-label={`打开 ${displayTitle}`} title="打开" className="mt-1 inline-flex items-center gap-1 text-xs text-[var(--muted-foreground)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand)]"><ArrowSquareOutIcon className="h-3 w-3" aria-hidden="true" />打开</button>}
        </div>
        {(onOpenRecord || onRenameRecord || onDeleteRecord) && <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label="更多卡片操作" title="更多" onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} className="absolute right-0 top-1/2 inline-flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--hover-bg)] hover:text-[var(--foreground)]">
              <DotsThreeVerticalIcon className="h-4 w-4" aria-hidden="true" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="bottom" sideOffset={4} className="w-36 rounded-xl p-1">
            {onOpenRecord && <DropdownMenuItem disabled={status === 'draft' || status === 'unknown'} onClick={(event) => { event.stopPropagation(); onOpenRecord(record.id); }} className="!h-8 rounded-lg px-2 py-0">
              <ArrowSquareOutIcon className="mr-2 h-4 w-4" aria-hidden="true" />打开
            </DropdownMenuItem>}
            {onRenameRecord && <DropdownMenuItem disabled={status !== 'linked'} onClick={(event) => { event.stopPropagation(); setEditingTitle(title); setEditingRecord(record); }} className="!h-8 rounded-lg px-2 py-0">
              <PencilSimpleIcon className="mr-2 h-4 w-4" aria-hidden="true" />编辑
            </DropdownMenuItem>}
            {onDeleteRecord && <DropdownMenuItem onClick={(event) => { event.stopPropagation(); onDeleteRecord(record.id); }} className="!h-8 rounded-lg px-2 py-0 text-[var(--destructive)] focus:text-[var(--destructive)]">
              <TrashIcon className="mr-2 h-4 w-4" aria-hidden="true" />{t(record.note_path ? 'multidimensionalTable.deleteNote' : 'editor.table.deleteRow')}
            </DropdownMenuItem>}
          </DropdownMenuContent>
        </DropdownMenu>}
      </div>
      {status === 'unknown' && <div className="mt-2 text-xs text-[var(--muted-foreground)]">无法确认关联状态</div>}
    </article>;
  };
  const renderListEntry = (item: KanbanCardEntry) => {
    if (item.kind === 'record' && item.record) return renderRecordCard(item.record);
    return <article aria-hidden="true" className="multidimensional-table__kanban-card pointer-events-none rounded-lg border border-[var(--border)] px-2 py-2 opacity-50">
      {item.kind === 'internal-preview' && item.record
        ? <TableRecordTitle record={item.record} titleField={titleField} renderValue={renderValue} noteIconForRecord={noteIconForRecord} titleClassName="min-w-0 break-words" className="text-sm font-medium leading-5 text-[var(--foreground)]" />
        : <div className="min-w-0 break-words text-sm font-medium leading-5 text-[var(--foreground)]">{item.label}</div>}
    </article>;
  };
  const previewLaneOptions = (() => {
    if (!draggingLaneId || !laneDropTarget) return laneOptions;
    const sourceIndex = laneOptions.findIndex((option) => option.id === draggingLaneId);
    if (sourceIndex < 0 || laneDropTarget.optionId === draggingLaneId) return laneOptions;
    const nextOptions = laneOptions.filter((option) => option.id !== draggingLaneId);
    const targetIndex = nextOptions.findIndex((option) => option.id === laneDropTarget.optionId);
    if (targetIndex < 0) return laneOptions;
    nextOptions.splice(targetIndex + (laneDropTarget.insertAfter ? 1 : 0), 0, laneOptions[sourceIndex]);
    return nextOptions;
  })();
  const laneInsertionsById = useMemo(() => {
    const result = new Map<string, CardListWindowInsertion<KanbanCardEntry>[]>();
    const addInsertion = (groupId: string, beforeRecordId: string | null, item: KanbanCardEntry) => {
      const items = groupId === KANBAN_UNASSIGNED_GROUP_ID ? unassignedItems : laneItemsById.get(groupId);
      if (!items) return;
      const indexes = groupId === KANBAN_UNASSIGNED_GROUP_ID ? unassignedIndexes : laneIndexesById.get(groupId);
      const index = beforeRecordId === null ? items.length : indexes?.get(beforeRecordId) ?? items.length;
      const existing = result.get(groupId);
      if (existing) existing.push({ index, item });
      else result.set(groupId, [{ index, item }]);
    };

    if (externalDropPreview) {
      const groupId = externalDropPreview.groupId;
      addInsertion(groupId, externalDropPreview.beforeRecordId, {
        id: `external:${groupId}:${externalDropPreview.beforeRecordId ?? 'end'}`,
        kind: 'external-preview',
        label: externalDropPreview.label,
      });
    }
    if (showInsertionPreview && draggedRecord && dropTarget) {
      addInsertion(dropTarget.groupId, dropTarget.beforeRecordId, {
        id: `internal:${dropTarget.groupId}:${draggedRecord.id}:${dropTarget.beforeRecordId ?? 'end'}`,
        kind: 'internal-preview',
        record: draggedRecord,
      });
    }
    return result;
  }, [dropTarget, draggedRecord, externalDropPreview, laneIndexesById, laneItemsById, showInsertionPreview, unassignedIndexes, unassignedItems]);

  const laneTargetAt = (x: number, y: number, sourceOptionId: string) => {
    const element = document.elementFromPoint(x, y) as HTMLElement | null;
    const lane = element?.closest<HTMLElement>('[data-kanban-lane]');
    const targetOptionId = lane?.dataset.kanbanLane;
    if (!lane || !kanbanBoardRef.current?.contains(lane) || !targetOptionId || targetOptionId === sourceOptionId) return null;
    const bounds = lane.getBoundingClientRect();
    return { optionId: targetOptionId, insertAfter: x >= bounds.left + bounds.width / 2 };
  };

  const dropLocationAt = useCallback((x: number, y: number): KanbanDropLocation | null => {
    const element = document.elementFromPoint(x, y) as HTMLElement | null;
    const draggedRecordId = pointerDragRef.current?.active ? pointerDragRef.current.recordId : null;
    if (draggedRecordId && element?.closest<HTMLElement>('[data-kanban-record]')?.dataset.kanbanRecord === draggedRecordId) return null;
    const lane = element?.closest<HTMLElement>('[data-kanban-lane], [data-kanban-unassigned="true"]');
    const groupId = lane?.dataset.kanbanLane
      ?? (lane?.dataset.kanbanUnassigned === 'true' ? KANBAN_UNASSIGNED_GROUP_ID : null);
    if (!lane || !kanbanBoardRef.current?.contains(lane) || !groupId) return null;
    const cards = [...lane.querySelectorAll<HTMLElement>('[data-kanban-record]')]
      .filter((card) => card.dataset.kanbanRecord !== draggedRecordId);
    const beforeCard = cards.find((card) => {
      const bounds = card.getBoundingClientRect();
      return y < bounds.top + bounds.height / 2;
    });
    if (beforeCard) return { groupId, beforeRecordId: beforeCard.dataset.kanbanRecord ?? null };
    // The DOM contains only the current window or page. Dropping after its
    // final card means before its next record in the complete lane, not the
    // end of the lane.
    const lastId = cards.at(-1)?.dataset.kanbanRecord;
    const items = groupId === KANBAN_UNASSIGNED_GROUP_ID ? unassignedItems : laneItemsById.get(groupId);
    const lastIndex = lastId ? items?.findIndex((item) => item.recordId === lastId) ?? -1 : -1;
    const next = lastIndex >= 0 ? items?.slice(lastIndex + 1).find((item) => item.recordId !== draggedRecordId) : undefined;
    return { groupId, beforeRecordId: next?.recordId ?? null };
  }, [laneItemsById, unassignedItems]);

  useEffect(() => registerDropTarget<KanbanDragItem, KanbanDropLocation>({
    id: `kanban:${kanbanTargetId}`,
    priority: 100,
    hitTest: ({ x, y }) => dropLocationAt(x, y),
    locationKey: ({ groupId, beforeRecordId }) => `${groupId}:${beforeRecordId ?? ''}`,
    evaluate: (payload, location) => {
      const config = externalDropConfigRef.current;
      const records = payload.items.filter(isKanbanRecordDragResource);
      if (records.length === payload.items.length) {
        if (records.length !== 1) return { accepted: false, reason: 'unsupported-resource' };
        // 内部卡片移动只取决于“能否落盘”——canDropExternal 管的是外部笔记拖入，
        // 用它拦内部拖拽会让传了 onDropRecord 的看板变成整块只读。
        if (!config.onDropRecord) return { accepted: false, reason: 'read-only' };
        if (location.groupId !== KANBAN_UNASSIGNED_GROUP_ID
          && (!config.groupField.options?.some((option) => option.id === location.groupId) || !config.groupField.property_key)) {
          return { accepted: false, reason: 'unavailable' };
        }
        return { accepted: true };
      }
      const notes = payload.items.filter(isMarkdownNoteDragResource);
      if (notes.length === 0 || notes.length !== payload.items.length) {
        return { accepted: false, reason: 'unsupported-resource' };
      }
      if (!config.dropNotebookId || notes.some((note) => note.notebookId !== config.dropNotebookId)) {
        return { accepted: false, reason: 'wrong-notebook' };
      }
      if (!config.canDropExternal) return { accepted: false, reason: 'read-only' };
      if (location.groupId !== KANBAN_UNASSIGNED_GROUP_ID
        && (!config.groupField.options?.some((option) => option.id === location.groupId) || !config.groupField.property_key)) {
        return { accepted: false, reason: 'unavailable' };
      }
      if (!config.onExternalNoteDrop) return { accepted: false, reason: 'unavailable' };
      return { accepted: true };
    },
    onPreview: (preview: DropPreview<KanbanDragItem, KanbanDropLocation> | null) => {
      if (!preview?.decision.accepted) {
        setExternalDropPreview(null);
        setDropTarget(null);
        if (!pointerDragRef.current?.active) setDraggingRecordId(null);
        return;
      }
      const records = preview.payload.items.filter(isKanbanRecordDragResource);
      if (records.length === 1 && records.length === preview.payload.items.length) {
        setExternalDropPreview(null);
        setDraggingRecordId(records[0].recordId);
        setDropTarget((current) => current?.groupId === preview.location.groupId
          && current?.beforeRecordId === preview.location.beforeRecordId ? current : preview.location);
        return;
      }
      const notes = preview.payload.items.filter(isMarkdownNoteDragResource);
      const next = {
        groupId: preview.location.groupId,
        beforeRecordId: preview.location.beforeRecordId,
        label: notes.length === 1 ? notes[0].title : `${notes.length} 篇笔记`,
      };
      setDraggingRecordId(null);
      setDropTarget(null);
      setExternalDropPreview((current) => current?.groupId === next.groupId
        && current?.beforeRecordId === next.beforeRecordId && current?.label === next.label ? current : next);
    },
    onDrop: (payload, location) => {
      const records = payload.items.filter(isKanbanRecordDragResource);
      if (records.length === 1 && records.length === payload.items.length) {
        return externalDropConfigRef.current.onDropRecord?.(records[0].recordId, location.groupId, location.beforeRecordId);
      }
      return externalDropConfigRef.current.onExternalNoteDrop?.(
        payload.items.filter(isMarkdownNoteDragResource), location.groupId, location.beforeRecordId,
      );
    },
    onReject: (_payload, _groupId, reason) => {
      if (reason === 'unsupported-resource' || reason === 'wrong-notebook') {
        toast.warning(t('memo.fileTree.kanbanDropUnsupported'));
      } else if (reason === 'read-only') {
        toast.warning(t('multidimensionalTable.kanbanDropReadOnly'));
      } else if (reason === 'unavailable') {
        toast.warning(t('multidimensionalTable.kanbanDropUnavailable'));
      }
    },
    onError: (error) => toast.error(friendlyErrorMessage(error, t, 'errors.friendly.noteMove')),
  }), [dropLocationAt, kanbanTargetId, t]);

  const onLanePointerDown = (event: PointerEvent<HTMLElement>, optionId: string) => {
    if (event.button !== 0) return;
    event.preventDefault();
    lanePointerDragRef.current = { pointerId: event.pointerId, optionId, startX: event.clientX, startY: event.clientY, active: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onLanePointerMove = (event: PointerEvent<HTMLElement>) => {
    const drag = lanePointerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 6) return;
      drag.active = true;
      laneSelectionReleaseRef.current = suppressTextSelectionForDrag();
      setDraggingLaneId(drag.optionId);
    }
    const target = laneTargetAt(event.clientX, event.clientY, drag.optionId);
    if (target) setLaneDropTarget(target);
  };

  const onLanePointerUp = (event: PointerEvent<HTMLElement>) => {
    const drag = lanePointerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.active) {
      const hoveredLane = (document.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null)
        ?.closest<HTMLElement>('[data-kanban-lane]');
      const hoveredLaneId = hoveredLane && kanbanBoardRef.current?.contains(hoveredLane)
        ? hoveredLane.dataset.kanbanLane
        : undefined;
      const target = laneTargetAt(event.clientX, event.clientY, drag.optionId)
        ?? (hoveredLaneId === drag.optionId ? laneDropTarget : null);
      if (target) onReorderLane(drag.optionId, target.optionId, target.insertAfter);
    }
    lanePointerDragRef.current = null;
    setDraggingLaneId(null);
    setLaneDropTarget(null);
    laneSelectionReleaseRef.current?.();
    laneSelectionReleaseRef.current = null;
  };

  const onLanePointerCancel = () => {
    lanePointerDragRef.current = null;
    setDraggingLaneId(null);
    setLaneDropTarget(null);
    laneSelectionReleaseRef.current?.();
    laneSelectionReleaseRef.current = null;
  };

  const resetDrag = () => {
    pointerDragRef.current = null;
    setDraggingRecordId(null);
    setDropTarget(null);
  };

  const cancelKanbanDrag = () => {
    const drag = pointerDragRef.current;
    if (drag?.active) cancelDragSession(drag.sessionId);
    else resetDrag();
  };

  const onCardPointerDown = (event: PointerEvent<HTMLElement>, recordId: string) => {
    if (event.button !== 0) return;
    event.preventDefault();
    pointerDragRef.current = { pointerId: event.pointerId, recordId, sessionId: crypto.randomUUID(), startX: event.clientX, startY: event.clientY, active: false };
    kanbanBoardRef.current?.setPointerCapture?.(event.pointerId);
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
      setDraggingRecordId(drag.recordId);
      beginDragSession({
        sessionId: drag.sessionId,
        sourceId: `kanban:${kanbanTargetId}`,
        items: [{ kind: 'kanban-record', recordId: drag.recordId }],
      }, { x: event.clientX, y: event.clientY }, resetDrag);
    }
    moveDragSession(drag.sessionId, { x: event.clientX, y: event.clientY });
  };

  const onCardPointerUp = (event: PointerEvent<HTMLElement>) => {
    const drag = pointerDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.active) {
      endDragSession(drag.sessionId, { x: event.clientX, y: event.clientY });
      resetDrag();
      return;
    }
    const record = allRecords.find((item) => item.id === drag.recordId);
    resetDrag();
    if (record && (recordStatus?.(record) === 'linked' || recordStatus?.(record) === 'missing')) onOpenRecord?.(drag.recordId);
  };

  return <div ref={kanbanBoardRef} onPointerMove={onCardPointerMove} onPointerUp={onCardPointerUp} onPointerCancel={cancelKanbanDrag} className="flex min-h-0 flex-1 flex-col">
    <div className={`multidimensional-table__kanban-lanes flex w-max items-stretch gap-3 ${pageScroll ? 'px-12 py-1' : embeddedInEditor ? 'px-5 py-3' : 'px-4 py-1'}`}>
      <section data-kanban-unassigned="true" className={`multidimensional-table__kanban-lane flex shrink-0 flex-col rounded-xl border border-[var(--border)] ${unassignedCollapsed ? 'w-10 min-w-10 max-w-10' : 'w-64'}`}>
        <header className={`flex min-h-10 items-center gap-3 ${unassignedCollapsed ? 'w-full min-w-0 flex-col px-1.5 pt-3 pb-1.5' : 'justify-between px-3.5 pt-3.5 pb-1.5'}`}>
          {unassignedCollapsed ? <>
            <button type="button" aria-label="展开未分配泳道" title="展开未分配泳道" aria-expanded="false" onClick={() => setUnassignedCollapsed(false)} className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--hover-bg)] hover:text-[var(--foreground)]"><ChevronRight className="h-4 w-4" aria-hidden="true" /></button>
            <span className="max-w-full break-all text-center text-xs text-[var(--muted-foreground)]">{unassignedRecords.length}</span>
          </> : <>
            <h2 className="min-w-0 truncate text-sm font-semibold text-[var(--foreground)]">未分配</h2>
            <div className="flex shrink-0 items-center gap-1.5">
              <span className="text-xs text-[var(--muted-foreground)]">{unassignedRecords.length}</span>
              {onAddTask && <button type="button" aria-label="在未分配中添加任务" title="添加任务" disabled={!canAddTask} onClick={() => onAddTask(KANBAN_UNASSIGNED_GROUP_ID)} className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--hover-bg)] hover:text-[var(--foreground)] disabled:opacity-40"><Plus className="h-4 w-4" aria-hidden="true" /></button>}
              <button type="button" aria-label="折叠未分配泳道" title="折叠未分配泳道" aria-expanded="true" onClick={() => setUnassignedCollapsed(true)} className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--hover-bg)] hover:text-[var(--foreground)]"><ChevronLeft className="h-4 w-4" aria-hidden="true" /></button>
            </div>
          </>}
        </header>
        {!unassignedCollapsed && <KanbanLaneContent
          items={unassignedItems}
          insertions={laneInsertionsById.get(KANBAN_UNASSIGNED_GROUP_ID) ?? EMPTY_CARD_INSERTIONS}
          pageScroll={pageScroll}
          pageScrollRoot={pageScrollRoot}
          retainedRecordId={draggingRecordId}
          revealRecordId={revealUnassigned ? revealRecordId : undefined}
          onRecordRevealed={onRecordRevealed}
          emptyState={unassignedRecords.length === 0 && (laneInsertionsById.get(KANBAN_UNASSIGNED_GROUP_ID)?.length ?? 0) === 0
            ? <div className="multidimensional-table__kanban-empty pointer-events-none flex min-h-24 select-none items-center justify-center rounded-lg border border-dashed border-[var(--border)] px-4 text-center text-xs text-[var(--muted-foreground)]">无未分配数据</div>
            : undefined}
          renderItem={renderListEntry}
        />}
      </section>
      {previewLaneOptions.map((option) => {
        const group = groups.get(option.id) ?? [];
        const laneItems = laneItemsById.get(option.id) ?? EMPTY_KANBAN_ITEMS;
        const laneInsertions = laneInsertionsById.get(option.id) ?? EMPTY_CARD_INSERTIONS;
        return <section key={option.id} data-kanban-lane={option.id} className={`multidimensional-table__kanban-lane flex w-64 shrink-0 flex-col rounded-xl border border-[var(--border)] transition-opacity ${draggingLaneId === option.id ? 'opacity-50' : ''}`}>
          <header title="拖动调整泳道顺序" className="flex min-h-10 touch-none select-none cursor-grab items-center justify-between gap-3 px-3.5 pt-3.5 pb-1.5 active:cursor-grabbing" onPointerDown={(event) => onLanePointerDown(event, option.id)} onPointerMove={onLanePointerMove} onPointerUp={onLanePointerUp} onPointerCancel={onLanePointerCancel}>
            <h2 className="min-w-0 truncate text-sm font-semibold text-[var(--foreground)]">{option.label}</h2>
            <div className="flex shrink-0 items-center gap-1.5">
              <span className="text-xs font-normal text-[var(--muted-foreground)]">{group.length}</span>
              {onAddTask && <button type="button" aria-label={`在${option.label}中添加任务`} title="添加任务" disabled={!canAddTask} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); onAddTask(option.id); }} className="inline-flex h-6 w-6 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--hover-bg)] hover:text-[var(--foreground)] disabled:opacity-40"><Plus className="h-4 w-4" aria-hidden="true" /></button>}
            </div>
          </header>
          <KanbanLaneContent
            items={laneItems}
            insertions={laneInsertions}
            pageScroll={pageScroll}
            pageScrollRoot={pageScrollRoot}
            retainedRecordId={draggingRecordId}
            revealRecordId={revealRecordId && group.some((record) => record.id === revealRecordId) ? revealRecordId : undefined}
            onRecordRevealed={onRecordRevealed}
            emptyState={group.length === 0 && laneInsertions.length === 0
              ? <div className="multidimensional-table__kanban-empty pointer-events-none flex min-h-24 select-none items-center justify-center rounded-lg border border-dashed border-[var(--border)] px-4 text-center text-xs text-[var(--muted-foreground)]">拖动记录到此处</div>
              : undefined}
            renderItem={renderListEntry}
          />
        </section>;
      })}
      {onAddLane && <div className="flex min-h-10 w-10 shrink-0 flex-col items-center rounded-xl border border-dashed border-[var(--border)]">
        <button
        type="button"
        aria-label="新增看板列"
        title="新增列"
        disabled={!canAddLane}
        onClick={onAddLane}
        className="mt-3 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-40"
      ><Plus className="h-4 w-4" aria-hidden="true" /></button>
      </div>}
    </div>
    {draggedRecord && typeof document !== 'undefined' && createPortal(
      <article ref={floatingCardRef} data-kanban-floating-preview aria-hidden="true" className="multidimensional-table__kanban-card pointer-events-none fixed z-[1000] w-[252px] select-none rounded-lg border border-[var(--border)] px-2 py-2 shadow-lg" style={{ left: pointerPositionRef.current.x + 14, top: pointerPositionRef.current.y + 14 }}>
        <TableRecordTitle record={draggedRecord} titleField={titleField} renderValue={renderValue} noteIconForRecord={noteIconForRecord} titleClassName="min-w-0 break-words" className="text-sm font-medium leading-5 text-[var(--foreground)]" />
      </article>, document.body)}
    <Dialog open={Boolean(editingRecord)} onOpenChange={(open) => { if (!open && !savingEdit) setEditingRecord(null); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>编辑任务</DialogTitle></DialogHeader>
        <form onSubmit={(event) => {
          event.preventDefault();
          const title = editingTitle.trim();
          if (!editingRecord || !title || !onRenameRecord || savingEdit) return;
          setSavingEdit(true);
          void Promise.resolve().then(() => onRenameRecord(editingRecord.id, title)).then(() => {
            setEditingRecord(null);
          }).finally(() => {
            setSavingEdit(false);
          });
        }}>
          <Input autoFocus value={editingTitle} onChange={(event) => setEditingTitle(event.target.value)} disabled={savingEdit} aria-label="任务名称" />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={savingEdit} onClick={() => setEditingRecord(null)}>取消</Button>
            <Button type="submit" disabled={!editingTitle.trim() || savingEdit}>
              {savingEdit && <LoaderCircle className="mr-1.5 h-4 w-4 flowix-spin" aria-hidden="true" />}
              {savingEdit ? '保存中…' : '保存'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>;
}
