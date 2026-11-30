import { TREE_ICON_COLOR_CLASS } from '@shared/ui/tree-icon-color';

import documentCardPlaceholder from '@/assets/placeholder-document-card.jpg';
import { formatUpdatedAgo } from '@/lib/collection-updated-time';
import { friendlyErrorMessage } from '@/lib/friendly-error-message';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { getPropertyIconOption } from '@features/document/public/property-icon-options-api';
import { NotebookTreeFileIcon } from '@features/memo/public/file-icon-api';
import { type NotebookNoteDragResource } from '@features/memo/public/drag-resource-api';
import { Link2,Plus } from 'lucide-react';
import { useCallback,useEffect,useId,useRef,useState } from 'react';
import type { TableField,TableRecord } from './model';
import type { TableNoteDropPreview,TableNoteDropRejection } from './table-note-drop';
import { TableNoteDropOverlay } from './table-note-drop-overlay';
import { useTableNoteDropTarget,type TableNoteDropTargetRejection } from './use-table-note-drop-target';

type ValueRenderer = (record: TableRecord, field: TableField) => string;
interface GalleryDropLocation { beforeRecordId: string | null }

export function TableGalleryView({ records, titleField, fields, renderValue, imageUrl, noteThumbnail, onOpenRecord, onCreateBlankNote, onChooseData, recordStatus, noteIcon, canAddData = true, dropNotebookId, canDropExternal = false, previewExternalNoteDrop, nextRecordId, dropAreaRef, onExternalNoteDrop, pageScroll = false }: {
  records: TableRecord[];
  titleField: TableField;
  fields: TableField[];
  renderValue: ValueRenderer;
  imageUrl: (record: TableRecord, field: TableField) => string | null;
  noteThumbnail?: (record: TableRecord) => string | null;
  onOpenRecord: (record: TableRecord, anchorRect: DOMRect) => void;
  onCreateBlankNote?: () => void;
  onChooseData?: () => void;
  recordStatus?: (record: TableRecord) => 'draft' | 'linked' | 'unknown' | 'missing';
  noteIcon?: (record: TableRecord) => string | null;
  canAddData?: boolean;
  dropNotebookId?: string | null;
  canDropExternal?: boolean;
  previewExternalNoteDrop?: (notes: NotebookNoteDragResource[], beforeRecordId: string | null) => TableNoteDropPreview | TableNoteDropRejection;
  nextRecordId?: string | null;
  dropAreaRef?: { current: HTMLElement | null };
  onExternalNoteDrop?: (notes: NotebookNoteDragResource[], beforeRecordId: string | null) => void | Promise<void>;
  pageScroll?: boolean;
}) {
  const { t } = useI18n();
  const galleryId = useId();
  const galleryRef = useRef<HTMLDivElement | null>(null);
  const [dropPreview, setDropPreview] = useState<TableNoteDropPreview | null>(null);
  const imageField = fields.find((field) => field.type === 'Image');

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
    const recordIndex = records.findIndex((record) => record.id === card.dataset.galleryRecord);
    return { beforeRecordId: (insertAfter ? records[recordIndex + 1]?.id : undefined) ?? nextRecordId ?? null };
  }, [dropAreaRef, nextRecordId, records]);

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

  return <div ref={galleryRef} className={`multidimensional-table__gallery relative flex-1 ${pageScroll ? 'px-12' : 'px-5'}`}>
    <div className="multidimensional-table__gallery-grid grid w-full grid-cols-[repeat(auto-fill,minmax(min(100%,160px),1fr))] items-stretch gap-3.5">
      {renderedRecords.length === 0 && (onCreateBlankNote || onChooseData) ? <div className="col-span-full flex min-h-10 items-center justify-start gap-2 text-sm text-[var(--muted-foreground)]">
        {onCreateBlankNote && <button
          type="button"
          disabled={!canAddData}
          onClick={onCreateBlankNote}
          className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-left transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>添加笔记</span>
        </button>}
        {onChooseData && <button
          type="button"
          disabled={!canAddData}
          onClick={onChooseData}
          className="inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-left transition-colors hover:bg-[var(--muted)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Link2 className="h-4 w-4" aria-hidden="true" />
          <span>选择数据</span>
        </button>}
      </div> : (onCreateBlankNote || onChooseData) && <div className="flex h-[210px] min-w-0 flex-col overflow-hidden rounded-xl border border-dashed border-[color-mix(in_oklch,var(--border)_94%,var(--foreground)_6%)] bg-transparent text-sm text-[var(--muted-foreground)]">
        {onCreateBlankNote && <button
          type="button"
          disabled={!canAddData}
          onClick={onCreateBlankNote}
          className="flex min-h-0 flex-1 items-center justify-center gap-2 px-3 transition-colors hover:bg-[color-mix(in_oklch,var(--card)_98%,var(--foreground)_2%)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>添加笔记</span>
        </button>}
        {onCreateBlankNote && onChooseData && <span aria-hidden="true" className="mx-3 h-px w-auto shrink-0 bg-[var(--border)]" />}
        {onChooseData && <button
          type="button"
          disabled={!canAddData}
          onClick={onChooseData}
          className="flex min-h-0 flex-1 items-center justify-center gap-2 px-3 transition-colors hover:bg-[color-mix(in_oklch,var(--card)_98%,var(--foreground)_2%)] hover:text-[var(--foreground)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--brand)] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Link2 className="h-4 w-4" aria-hidden="true" />
          <span>选择数据</span>
        </button>}
      </div>}
      {renderedRecords.map((record) => {
        const cover = imageField ? imageUrl(record, imageField) : null;
        const notePreview = noteThumbnail?.(record) ?? null;
        const imageSources = [...new Set([notePreview, cover, documentCardPlaceholder].filter((source): source is string => Boolean(source)))];
        const missing = recordStatus?.(record) === 'missing';
        const iconValue = noteIcon?.(record);
        const icon = iconValue ? getPropertyIconOption(iconValue) : null;
        const isPreview = dropPreview?.draggedPaths.includes(record.note_path.replace(/\\/g, '/')) ?? false;
        return <button key={record.id} data-gallery-record={isPreview ? undefined : record.id} data-gallery-preview={isPreview ? 'true' : undefined} aria-hidden={isPreview || undefined} tabIndex={isPreview ? -1 : undefined} type="button" onClick={(event) => { if (!isPreview) onOpenRecord(record, event.currentTarget.getBoundingClientRect()); }} className={`group flex h-[210px] min-w-0 flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--card)] text-left transition-[background-color,border-color] hover:border-[color-mix(in_oklch,var(--border)_94%,var(--foreground)_6%)] hover:bg-[color-mix(in_oklch,var(--card)_98%,var(--foreground)_2%)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] ${isPreview ? 'pointer-events-none opacity-50' : ''}`}>
          <span className="flex h-[148px] w-full shrink-0 items-center justify-center overflow-hidden border-b border-[var(--border)] bg-[color-mix(in_srgb,var(--card)_97%,var(--foreground)_3%)]">
            <img
              src={imageSources[0]}
              alt=""
              loading="lazy"
              data-source-index="0"
              className={`h-full w-full object-cover ${imageSources[0] === documentCardPlaceholder ? 'opacity-50' : ''}`}
              onError={(event) => {
                const image = event.currentTarget;
                const nextIndex = Number(image.dataset.sourceIndex ?? '0') + 1;
                const nextSource = imageSources[nextIndex];
                if (!nextSource) return;
                image.dataset.sourceIndex = String(nextIndex);
                image.src = nextSource;
                image.classList.toggle('opacity-50', nextSource === documentCardPlaceholder);
              }}
            />
          </span>
          <span className="flex h-[61px] min-w-0 px-2 py-2.5">
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-1">
                {icon
                  ? <img src={icon.src} alt="" aria-hidden="true" draggable={false} className="h-4 w-4 shrink-0 object-contain" />
                  : <NotebookTreeFileIcon className={`h-4 w-4 shrink-0 ${TREE_ICON_COLOR_CLASS}`} />}
                <span className={`block min-w-0 truncate text-sm font-medium leading-5 ${missing ? 'text-[var(--muted-foreground)]' : 'text-[var(--foreground)]'}`}>{renderValue(record, titleField)}</span>
              </span>
              <span className="mt-0.5 block truncate text-xs leading-4 text-[var(--muted-foreground)]">
                {formatUpdatedAgo(record.updated_at, t)}
              </span>
            </span>
          </span>
        </button>;
      })}
    </div>
    <TableNoteDropOverlay active={Boolean(dropPreview)} dropAreaRef={dropAreaRef ?? galleryRef} />
  </div>;
}
