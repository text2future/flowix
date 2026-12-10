import { TREE_ICON_COLOR_CLASS } from '@shared/ui/tree-icon-color';

import { GalleryCardImage, type GalleryNotePreviewSource } from './gallery-card-image';
import { formatUpdatedAgo } from '@/lib/collection-updated-time';
import { friendlyErrorMessage } from '@/lib/friendly-error-message';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { LazyPropertyIcon } from '@features/document/public/property-icon-lazy-api';
import { NotebookTreeFileIcon } from '@features/memo/public/file-icon-api';
import { type NotebookNoteDragResource } from '@features/memo/public/drag-resource-api';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TableField, TableRecord } from './model';
import type { TableNoteDropPreview, TableNoteDropRejection } from './table-note-drop';
import { TableNoteDropOverlay } from './table-note-drop-overlay';
import { useTableCardRowWindow } from './use-table-card-row-window';
import { useTableNoteDropTarget, type TableNoteDropTargetRejection } from './use-table-note-drop-target';

type ValueRenderer = (record: TableRecord, field: TableField) => string;
interface GalleryDropLocation { beforeRecordId: string | null }
const GALLERY_CARD_GAP = 10;
const GALLERY_CARD_MIN_WIDTH = 160;
const GALLERY_CARD_IMAGE_HEIGHT_RATIO = 6 / 5;
const GALLERY_CARD_METADATA_HEIGHT = 61;
const GALLERY_CARD_BORDER_WIDTH = 2;

export function TableGalleryView({ records, titleField, fields, renderValue, imageUrl, imageUnavailable, onRetryImage, noteThumbnail, notePreviewSource, onOpenRecord, recordStatus, noteIcon, dropNotebookId, canDropExternal = false, previewExternalNoteDrop, nextRecordId, dropAreaRef, onExternalNoteDrop, pageScroll = false, scrollRoot = null, virtualized = true, onVisibleRecordIdsChange }: {
  records: TableRecord[];
  titleField: TableField;
  fields: TableField[];
  renderValue: ValueRenderer;
  imageUrl: (record: TableRecord, field: TableField) => string | null;
  imageUnavailable?: (record: TableRecord, field: TableField) => boolean;
  onRetryImage?: (record: TableRecord, field: TableField) => void;
  noteThumbnail?: (record: TableRecord) => string | null;
  notePreviewSource?: (record: TableRecord) => GalleryNotePreviewSource | null;
  onOpenRecord: (record: TableRecord, anchorRect: DOMRect) => void;
  recordStatus?: (record: TableRecord) => 'draft' | 'linked' | 'unknown' | 'missing';
  noteIcon?: (record: TableRecord) => string | null;
  dropNotebookId?: string | null;
  canDropExternal?: boolean;
  previewExternalNoteDrop?: (notes: NotebookNoteDragResource[], beforeRecordId: string | null) => TableNoteDropPreview | TableNoteDropRejection;
  nextRecordId?: string | null;
  dropAreaRef?: { current: HTMLElement | null };
  onExternalNoteDrop?: (notes: NotebookNoteDragResource[], beforeRecordId: string | null) => void | Promise<void>;
  pageScroll?: boolean;
  scrollRoot?: HTMLDivElement | null;
  virtualized?: boolean;
  onVisibleRecordIdsChange?: (ids: string[]) => void;
}) {
  const { t } = useI18n();
  const galleryId = useId();
  const galleryRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [gridWidth, setGridWidth] = useState(0);
  const [dropPreview, setDropPreview] = useState<TableNoteDropPreview | null>(null);
  const imageField = fields.find((field) => field.type === 'Image');
  const recordIndexById = useMemo(() => new Map(records.map((record, index) => [record.id, index])), [records]);

  useLayoutEffect(() => {
    const grid = gridRef.current;
    if (!grid) return;
    const updateWidth = () => setGridWidth((width) => Math.abs(width - grid.clientWidth) < 1 ? width : grid.clientWidth);
    updateWidth();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateWidth);
    observer?.observe(grid);
    window.addEventListener('resize', updateWidth);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateWidth);
    };
  }, []);

  useEffect(() => {
    if (!dropPreview) return;
    galleryRef.current?.querySelector<HTMLElement>('[data-gallery-preview]')?.scrollIntoView?.({ block: 'nearest' });
  }, [dropPreview]);

  const dropPositionAt = useCallback((x: number, y: number): GalleryDropLocation | null => {
    const root = galleryRef.current;
    if (!root) return null;
    const dropArea = dropAreaRef?.current ?? root;
    const rootBounds = dropArea.getBoundingClientRect();
    if (x < rootBounds.left || x > rootBounds.right || y < rootBounds.top || y > rootBounds.bottom) return null;
    const cards = [...root.querySelectorAll<HTMLElement>('[data-gallery-record]')]
      .filter((candidate) => {
        const bounds = candidate.getBoundingClientRect();
        return bounds.bottom > rootBounds.top && bounds.top < rootBounds.bottom
          && bounds.right > rootBounds.left && bounds.left < rootBounds.right;
      });
    if (!cards.length) return { beforeRecordId: nextRecordId ?? null };

    // DOM hit testing can land on a transparent overlay in embedded workspaces.
    // Use the gallery/card rectangles so drop detection is independent of the
    // element under the pointer and still works in the gaps between cards.
    const card = cards.reduce((nearest, candidate) => {
      const bounds = candidate.getBoundingClientRect();
      const nearestBounds = nearest.getBoundingClientRect();
      const distance = Math.hypot(x - (bounds.left + bounds.width / 2), y - (bounds.top + bounds.height / 2));
      const nearestDistance = Math.hypot(x - (nearestBounds.left + nearestBounds.width / 2), y - (nearestBounds.top + nearestBounds.height / 2));
      return distance < nearestDistance ? candidate : nearest;
    });
    const index = cards.indexOf(card);
    const bounds = card.getBoundingClientRect();
    const insertAfter = x >= bounds.left + bounds.width / 2;
    const neighboringId = cards[index + (insertAfter ? 1 : 0)]?.dataset.galleryRecord;
    if (neighboringId) return { beforeRecordId: neighboringId };
    const recordIndex = recordIndexById.get(card.dataset.galleryRecord ?? '') ?? -1;
    return { beforeRecordId: (recordIndex >= 0 && insertAfter ? records[recordIndex + 1]?.id : undefined) ?? nextRecordId ?? null };
  }, [dropAreaRef, nextRecordId, recordIndexById, records]);

  const previewGalleryDrop = useCallback((notes: NotebookNoteDragResource[], location: GalleryDropLocation) => (
    previewExternalNoteDrop?.(notes, location.beforeRecordId) ?? { reason: 'unavailable' as const }
  ), [previewExternalNoteDrop]);
  const onGalleryDropPreview = useCallback((preview: TableNoteDropPreview | null) => {
    setDropPreview((current) => preview && current
      && current.records.length === preview.records.length
      && current.records.every((record, index) => record.id === preview.records[index].id)
      && current.draggedPaths.join('\0') === preview.draggedPaths.join('\0') ? current : preview);
  }, []);
  const onGalleryDropReject = useCallback((reason: TableNoteDropTargetRejection) => {
    if (reason === 'unsupported-resource' || reason === 'wrong-notebook' || reason === 'unavailable') {
      toast.warning(t('memo.fileTree.galleryDropUnsupported'));
    } else if (reason === 'read-only') {
      toast.warning(t('multidimensionalTable.galleryDropReadOnly'));
    } else if (reason === 'filtered') {
      toast.warning(t('multidimensionalTable.galleryDropFiltered'));
    }
  }, [t]);
  useTableNoteDropTarget({
    id: `gallery:${galleryId}`,
    active: true,
    notebookId: dropNotebookId ?? null,
    canDrop: canDropExternal,
    canHandleDrop: Boolean(previewExternalNoteDrop && onExternalNoteDrop),
    hitTest: ({ x, y }) => dropPositionAt(x, y),
    locationKey: ({ beforeRecordId }) => beforeRecordId ?? 'end',
    preview: previewGalleryDrop,
    onPreview: onGalleryDropPreview,
    onDrop: (notes, location) => onExternalNoteDrop?.(notes, location.beforeRecordId),
    onReject: onGalleryDropReject,
    onError: (error) => toast.error(friendlyErrorMessage(error, t, 'errors.friendly.noteMove')),
  });

  const renderedRecords = dropPreview?.records ?? records;
  const columns = Math.max(1, Math.floor((gridWidth + GALLERY_CARD_GAP) / (GALLERY_CARD_MIN_WIDTH + GALLERY_CARD_GAP)));
  const cardWidth = gridWidth > 0
    ? (gridWidth - GALLERY_CARD_GAP * (columns - 1)) / columns
    : GALLERY_CARD_MIN_WIDTH;
  const imageHeight = Math.max(0, cardWidth - GALLERY_CARD_BORDER_WIDTH) * GALLERY_CARD_IMAGE_HEIGHT_RATIO;
  const cardHeight = imageHeight + GALLERY_CARD_METADATA_HEIGHT + GALLERY_CARD_BORDER_WIDTH;
  const rowSize = cardHeight + GALLERY_CARD_GAP;
  const rowCount = Math.ceil(renderedRecords.length / columns);
  const { rows, totalHeight } = useTableCardRowWindow({
    count: rowCount, rowSize, scrollRoot, contentRef: galleryRef,
    enabled: virtualized, overscan: 3,
  });
  const visibleRecordIds = useMemo(() => rows.flatMap((row) => Array.from({ length: columns }, (_, column) => row.index * columns + column)
    .map((entryIndex) => renderedRecords[entryIndex]?.id)
    .filter((id): id is string => Boolean(id))), [columns, renderedRecords, rows]);
  useEffect(() => { onVisibleRecordIdsChange?.(visibleRecordIds); }, [onVisibleRecordIdsChange, visibleRecordIds]);

  const renderRecordCard = (record: TableRecord) => {
    const cover = imageField ? imageUrl(record, imageField) : null;
    const notePreview = noteThumbnail?.(record) ?? null;
    const imageSources = [...new Set([notePreview, cover].filter((source): source is string => Boolean(source)))];
    const missing = recordStatus?.(record) === 'missing';
    const iconValue = noteIcon?.(record);
    const isPreview = dropPreview?.draggedPaths.includes(record.note_path.replace(/\\/g, '/')) ?? false;
    return <div key={record.id} className="relative min-w-0"><button data-gallery-record={isPreview ? undefined : record.id} data-gallery-preview={isPreview ? 'true' : undefined} aria-hidden={isPreview || undefined} tabIndex={isPreview ? -1 : undefined} type="button" onClick={(event) => { if (!isPreview) onOpenRecord(record, event.currentTarget.getBoundingClientRect()); }} className={`group flex h-full w-full min-w-0 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-left transition-[background-color,border-color] hover:border-[color-mix(in_oklch,var(--border)_94%,var(--foreground)_6%)] hover:bg-[color-mix(in_oklch,var(--card)_98%,var(--foreground)_2%)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] ${isPreview ? 'pointer-events-none opacity-50' : ''}`}>
      <span style={{ height: imageHeight }} className="flex aspect-[5/6] w-full shrink-0 items-center justify-center overflow-hidden border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--card)_97%,var(--foreground)_3%)]">
        <GalleryCardImage sources={imageSources} note={isPreview ? null : notePreviewSource?.(record) ?? null} />
      </span>
      <span className="flex h-[61px] min-h-0 min-w-0 shrink-0 px-2 py-2.5">
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1">
            {iconValue
              ? <LazyPropertyIcon value={iconValue} />
              : <NotebookTreeFileIcon className={`h-4 w-4 shrink-0 ${TREE_ICON_COLOR_CLASS}`} />}
            <span className={`block min-w-0 truncate text-sm font-medium leading-5 ${missing ? 'text-[var(--muted-foreground)]' : 'text-[var(--foreground)]'}`}>{renderValue(record, titleField)}</span>
          </span>
          <span className="mt-0.5 block truncate text-xs leading-4 text-[var(--muted-foreground)]">
            {formatUpdatedAgo(record.updated_at, t)}
          </span>
        </span>
      </span>
    </button>
    {!isPreview && imageField && onRetryImage && imageUnavailable?.(record, imageField) && <button type="button"
      aria-label={`重试封面：${renderValue(record, titleField)}`} title="封面不可用，点击重试"
      onClick={() => onRetryImage(record, imageField)}
      className="absolute right-2 top-2 rounded bg-[var(--card)] px-2 py-1 text-xs text-[var(--foreground)] shadow focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand)]">重试封面</button>}
    </div>;
  };

  return <div ref={galleryRef} className={`multidimensional-table__gallery relative flex-1 pt-2 ${pageScroll ? 'px-12' : 'px-5'}`}>
    <div ref={gridRef} className="multidimensional-table__gallery-grid relative w-full" style={{ height: renderedRecords.length ? Math.max(0, totalHeight - GALLERY_CARD_GAP) : 0 }}>
      {renderedRecords.length > 0 && rows.map((row) => <div
        key={row.index}
        data-gallery-row={row.index}
        className="absolute left-0 top-0 grid w-full items-stretch gap-2.5"
        style={{ top: row.start, height: cardHeight, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: columns }, (_, column) => {
          const entryIndex = row.index * columns + column;
          const record = renderedRecords[entryIndex];
          return record ? renderRecordCard(record) : null;
        })}
      </div>)}
    </div>
    <TableNoteDropOverlay active={Boolean(dropPreview)} dropAreaRef={dropAreaRef ?? galleryRef} />
  </div>;
}
