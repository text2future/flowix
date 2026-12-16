'use client';

import { TableRecordsFooter } from './table-records-footer';
import { findUnlinkedTableNotes, TableUnlinkedNotes } from './table-unlinked-notes';

import { DialogFooter } from '@shared/ui/dialog-footer';
import { createPortal } from 'react-dom';
import { CollectionNoteFilterSlot } from '@shared/ui/collection-note-filter-slot';
import { useCollectionScrollRoot } from '@shared/ui/collection-scroll-context';

import { noteViewOptions, calendarDateChoices } from './note-view-options';
import { CollectionActionsPortal } from '@shared/ui/collection-actions';
import { collectionTabFontSizeClassName } from '@shared/ui/collection-tab-bar';
import { resolveTableView } from './view-selection';
import { hasMoreTableRecords } from './table-visible-records';
import { useTableRecordWindow } from './use-table-record-window';
import { useRecordRevealScroll } from './use-record-reveal-scroll';
import { useTableViewManagement } from './use-table-view-management';
import { tableColumns, type TableColumnStyle } from './table-view-config';
import { TableColumnResize } from './table-column-resize';
import { useColumnResizePreview } from './use-column-resize-preview';
import { useTableTitle } from './use-table-title';
import { notePropertyEditorValue, isCalendarCreateWritableField } from './table-note-properties';
import { normalizeNoteFilterCondition } from '@features/collection/public/note-filter-api';
import { subscribeCollectionDatasetFilter } from '@features/collection/public/dataset-filter-api';
import { useTableRecords } from './use-table-records';
import { isTableDatabaseNote } from './table-database-filter';
import {
  ColorValueInput,
  DateValueInput,
  IconValueInput,
  MultiSelectValueInput,
  NotePropertyImageValue,
  PropertyValueTypographyContext,
  propertyImagePaths as imagePaths,
  propertyValueTypography,
  SelectValueInput,
} from '@features/document/public/table-property-input-api';
import { DeletePresetDialog } from '@features/properties/public/delete-preset-dialog-api';
import { NoteCreatePicker } from './note-create-picker';
import { collectionSessionKey } from '@/lib/collection-session-key';
import { MultidimensionalTableLoadingSkeleton } from '@shared/ui/multidimensional-table-loading-skeleton';
import { FlowixCheckbox } from '@shared/ui/flowix-checkbox';


import { reviseCollection } from '@features/collection/public/model-api';
import { useContext, useCallback, useEffect, useImperativeHandle, useId, useMemo, useRef, useState } from 'react';
import { ChevronRight, LoaderCircle, Plus, MousePointerClick } from 'lucide-react';
import { collections, notes as notesClient, windows, type NoteEntry } from '@platform/tauri/client';
import { NOTE_COLOR_HEX } from '@features/memo/public/tree-metadata-api';
import { canonicalPath, joinNotebookMemoPath } from '@/lib/path';
import { resolveNoteThumbnailSrc } from '@/lib/note-thumbnail';
import { CollectionAreaMenu } from '@shared/ui/collection-area-menu';
import type { CollectionAreaMenuItem } from '@shared/ui/collection-area-menu';
import { useTableAreaNotes } from './use-table-area-notes';
import { toast } from '@/lib/toast';
import { canonicalizePropertyKey } from '@features/properties/public/property-key-api';
import { getAllPresets, type PropertyPreset } from '@features/document/public/property-model-api';
import { usePropertyPresets } from '@features/properties/public/preset-api';
import { createFileBrowserTarget } from '@features/workspace/public/browser-column-api';
import { openSurfaceAtPosition } from '@features/workspace/public/open-surface-api';
import { CollectionTitle } from '@features/collection/public/title-api';
import { displayTitleFromFilename } from '@/lib/utils';
import { collectionDisplayName } from '@features/collection/public/model-api';
import { Button } from '@shared/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@shared/ui/dialog';
import { OverlayScrollbar } from '@shared/ui/overlay-scrollbar';
import { Popover, PopoverContent } from '@shared/ui/popover';
import { useI18n } from '@/lib/i18n';
import { getPropertyTypeDefinition } from '@/lib/property-types';
import {
  createUuidV7,
  type MultidimensionalTableDocument,
  type TableField,
  type TableRecord,
  type TableFieldOption,
  type TableAutoCollectCondition,
  type TableAutoCollectConfig,
  tableAutoCollectConfig,
  withTableAutoCollect,
  canEditTableAutoCollectFilter,
} from './model';
import {
  BUILTIN_TABLE_FIELDS,
  NOTE_CALENDAR_DATE_FIELD_ID, NOTE_FILENAME_FIELD_ID,
  NOTE_CREATED_AT_FIELD_ID, NOTE_UPDATED_AT_FIELD_ID, NOTE_SIZE_FIELD_ID,
  builtinPresetTableField,
  builtinTableFieldLabel,
  builtinTableFieldValue,
} from './builtin-fields';
import { groupRecordsByValue, groupTableRecordIndexes } from './view-index';
import { viewSortValue } from './view-records';
import { useTableGroupedRecords } from './use-table-grouped-records';
import { useTableImages } from './use-table-images';
import { TableGalleryView } from './table-gallery-view';
import { TableCalendarView, TableKanbanView } from './table-secondary-views';
import { TableNoteDropOverlay } from './table-note-drop-overlay';
import { TableSortButton, tableSortDirection } from './table-sort-button';
import { TableDatasetMenu } from './table-dataset-menu';
import { sortFields } from './field-order';
import { useTableColumnDrag } from './use-table-column-drag';
import { useTableRowDrag } from './use-table-row-drag';
import { useTableVirtualWindow } from './use-table-virtual-window';
import { useTableInteractionRetention } from './use-table-interaction-retention';
import { reorderExplicitTableRecords } from './table-reorder-records';
import { useAutoContentColumnWidths, type AutoColumnContent } from './use-auto-content-column-widths';
import { AutoColumnValueCache, computeAutoSizedColumns } from './table-auto-columns';
import { DatasetFieldVisibilityButton, datasetFieldVisibility } from './table-dataset-visibility';
import { TableIdentityMismatchScreen, TableLoadErrorScreen } from './table-view-state-screens';
import { useTableStructureCommands } from './use-table-structure-commands';
import type { TableDocumentViewProps } from './table-document-view-props';
import { TableFieldList } from './table-field-list';
import { TableBooleanInput, TableNumberInput, TableRecordRow, TableRowSelectionCount } from './table-record-row';
import { TableTagValueInput } from './table-tag-value-input';
import { TableTextValueInput } from './table-text-value-input';
import { NOTE_CALENDAR_DATE_FIELDS, useCalendarController } from './use-calendar-controller';
import { TableFieldEditorForm, TableFieldHeader, TablePresetMenu } from './table-field-header';
import { CollectionViewMenu as TableViewMenu, useViewAddWizard } from '@features/collection/public/view-menu-api';
import { TabStripItem } from '@features/collection/public/tab-api';
import { CollectionTabBar, CollectionTabStrip } from '@shared/ui/collection-tab-bar';
import { useTableSession } from './use-table-session';
import { useTableCellWriter, type TableCellSaveStatus } from './use-table-cell-writer';
import { useTableViewSelection } from './use-table-view-selection';
import { tableFieldUsesPropertyKey } from './table-preset-bindings';
import { visibleFieldIds } from './table-view-config';
import { displayTableFieldValue } from './table-cell-display';
import { IncompatibleViewEmptyState } from './incompatible-view-empty-state';
import { useTableNoteLinking } from './use-table-note-linking';
import { useTableNoteDrop } from './use-table-note-drop';
import { useTableFieldEdits } from './use-table-field-edits';
import { useTableCalendarNotes } from './use-table-calendar-notes';
import { useTableKanban } from './use-table-kanban';
import { CollectionTrackReporter } from './collection-track-reporter';
import {
  calendarDateKey,
  calendarDateTimeForTimestamp,
  EMBEDDED_GALLERY_PAGE_SIZE,
  EMBEDDED_TABLE_PAGE_SIZE,
  FIELD_TYPE_CHOICES,
  fieldLabel,
  fieldTypeIconKind,
  fieldTypeLabel,
  isoDate,
  noteKeyForRecord,
  SCROLL_PAGE_SIZE,
  TABLE_ACTION_COLUMN_MIN_WIDTH,
  TABLE_FIELD_WIDTHS,
} from './table-view-helpers';


export type { TableDocumentViewProps } from './table-document-view-props';

const EMPTY_CELL_STATUSES: ReadonlyMap<string, TableCellSaveStatus> = new Map();
/** 不在集合外壳里时右键菜单为空：触发器不动系统菜单，也不渲染任何项。 */
const NO_AREA_MENU_ITEMS: CollectionAreaMenuItem[] = [];

export function TableDocumentView(props: TableDocumentViewProps) {
  const sessionKey = collectionSessionKey(props);
  return <TableDocumentViewSession key={sessionKey} {...props} />;
}

function TableDocumentViewSession({
  onSurfaceLifecycleReady,
  reportPresentation,
  filePath,
  fileIdentity,
  notebookPath,
  notebookId,
  expectedCollectionId,
  initialViewId,
  onActiveViewChange,
  showNavigation = true,
  collectionActionsHost,
  assetFilterMenu,
  onOpenAssetFilter,
  onDatasetFilterOpenChange,
  panelControlsRef,
  showNavTitle = true,
  editable = true,
  canCreateFields = true,
  canCreateRecords = true,
  showAssociateNoteAction = canCreateRecords,
  showAddNoteAction = false,
  canDeleteViews = true,
  embeddedInEditor = false,
  onRemoveReference,
  trailingActions,
  onFilePathChange,
  bannerVisible = null,
  onToggleBannerVisibility,
  pageScroll = false,
  onActiveLayoutChange,
  collectionAreaMenu = false,
}: TableDocumentViewProps) {
  const noteFilterSlot = useContext(CollectionNoteFilterSlot);
  const collectionScrollRoot = useCollectionScrollRoot();
  const tablePageSize = embeddedInEditor ? EMBEDDED_TABLE_PAGE_SIZE : SCROLL_PAGE_SIZE;
  const valueTypography = useMemo(() => propertyValueTypography(
    embeddedInEditor ? 'var(--editor-font-size, 16px)' : 'var(--font-size, 16px)',
    embeddedInEditor,
  ), [embeddedInEditor]);
  const galleryPageSize = embeddedInEditor ? EMBEDDED_GALLERY_PAGE_SIZE : SCROLL_PAGE_SIZE;
  const [currentFilePath, setCurrentFilePath] = useState(filePath);
  useEffect(() => setCurrentFilePath(filePath), [filePath]);
  const { t } = useI18n();
  const { fields: propertyFields } = usePropertyPresets();
  const tablePresets = useMemo(() => {
    const presets = getAllPresets(propertyFields, (key) => t(key));
    return {
      custom: presets.filter((preset) => preset.source === 'custom'),
      system: presets.filter((preset) => preset.source === 'builtin'),
    };
  }, [propertyFields, t]);
  const tableSession = useTableSession({ filePath: currentFilePath, fileIdentity, notebookPath, notebookId, expectedCollectionId, editable });
  const {
    document, loadError, saving, saveFailed, setSaving, reportSaveFailure, notes, setNotes, resolvedNotebookId,
    notesLoadError, load, save: saveSession, flush: flushSession, loadSequenceRef, loadGeneration, isCurrentSession, pendingNotePropertiesRef,
  } = tableSession;
  const collectionFilterFields = useMemo(() => [
    ...(document?.dataset.schema.fields ?? []),
    ...[...tablePresets.system, ...tablePresets.custom].map((preset) => ({
      id: preset.key,
      property_key: preset.key,
      type: preset.kind,
    })),
  ], [document, tablePresets]);
  const latestDocumentRef = useRef(document);
  latestDocumentRef.current = document;
  useEffect(() => {
    if (!embeddedInEditor || !expectedCollectionId || !notebookId || !notebookPath || !onFilePathChange) return;
    const pathIsUnusable = Boolean(loadError)
      || Boolean(document && document.collection.id !== expectedCollectionId);
    if (!pathIsUnusable) return;

    let active = true;
    void collections.resolve(notebookId, expectedCollectionId).then((indexedTable) => {
      if (!active) return;
      if (indexedTable.identityConflict || indexedTable.parseState !== 'valid') return;
      const indexedPath = joinNotebookMemoPath(notebookPath, indexedTable.relativePath);
      if (!indexedPath || canonicalPath(indexedPath) === canonicalPath(currentFilePath)) return;
      onFilePathChange(indexedPath);
    }).catch(() => undefined);

    return () => { active = false; };
  }, [document, embeddedInEditor, expectedCollectionId, currentFilePath, loadError, notebookId, notebookPath, onFilePathChange]);
  const save = useCallback(async (...args: Parameters<typeof saveSession>) => {
    if (!editable) return false;
    return saveSession(...args);
  }, [editable, saveSession]);
  const { activeViewId, activeView, activateView, selectView } = useTableViewSelection({
    document, initialViewId, editable, saving, save, onActiveViewChange,
  });
  const tableGroupField = activeView?.layout === 'table' && typeof activeView.config.group_by === 'string' ? activeView.config.group_by : null;
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  useEffect(() => { setCollapsedGroups(new Set()); }, [activeViewId, tableGroupField]);
  const setTableGroup = useCallback(async (fieldId: string) => {
    const current = latestDocumentRef.current;
    if (!current || !activeViewId || !editable || saving) return;
    const next = { ...current, collection: reviseCollection(current.collection), views: { ...current.views,
      items: current.views.items.map((view) => {
        if (view.id !== activeViewId || view.layout !== 'table') return view;
        const config = { ...view.config };
        if (config.group_by === fieldId) delete config.group_by;
        else config.group_by = fieldId;
        return { ...view, config };
      }) } };
    await save(next);
  }, [activeViewId, editable, saving, save]);
  const columnStyles = useMemo(() => tableColumns(activeView), [activeView]);
  const saveColumnStyle = useCallback(async (viewId: string, fieldId: string, patch: { width?: number | null; wrap?: boolean; scoreDisplay?: TableColumnStyle['scoreDisplay']; scoreMax?: number }) => {
    const current = latestDocumentRef.current;
    if (!current || !editable || saving) return;
    const view = current.views.items.find((item) => item.id === viewId && item.layout === 'table');
    if (!view) return;
    const columns = { ...tableColumns(view) };
    const style: TableColumnStyle = { ...columns[fieldId]?.style };
    if (patch.width === null) delete style.width;
    else if (patch.width !== undefined) style.width = patch.width;
    if (patch.wrap !== undefined) style.wrap = patch.wrap;
    if (patch.scoreDisplay !== undefined) style.scoreDisplay = patch.scoreDisplay;
    if (patch.scoreMax !== undefined) style.scoreMax = patch.scoreMax;
    if (Object.keys(style).length) columns[fieldId] = { style };
    else delete columns[fieldId];
    const next = { ...current, collection: reviseCollection(current.collection), views: { ...current.views,
      items: current.views.items.map((item) => item.id === viewId ? { ...item, config: { ...item.config, columns } } : item) } };
    await save(next);
  }, [editable, saving, save]);
  const saveColumnWidth = useCallback((viewId: string, fieldId: string, width: number | null) =>
    saveColumnStyle(viewId, fieldId, { width }), [saveColumnStyle]);
  const { preview: columnResizePreview, setPreview: setColumnResizePreview, commit: commitColumnWidth } = useColumnResizePreview(saveColumnWidth);
  const {
    tabEdit,
    managingViewId, cancelManageViewRename,
    managingViewName, setManagingViewName, manageViewRenameInputRef, closeViewManagement,
    viewPendingDelete, cancelDeleteView, beginRenameView, renameView,
    reorderViews,
    beginManageViewRename, finishManageViewRename, requestDeleteView, confirmDeleteView,
  } = useTableViewManagement({ session: tableSession,
    save, editable, canDeleteViews, activeViewId, activateView });
  /** 右键菜单打开中的 tab（笔记视图 id 或宿主 tab key）：菜单存续期间给 tab 上背景提示。 */
  const [tabMenuKey, setTabMenuKey] = useState<string | null>(null);
  /** 最近一次右键的 tab 宽度：右键 → 重命名时输入框与原 tab 同宽（双击路径直接现场量）。 */
  const tabEditWidthRef = useRef(48);
  const { showTableTitle, toggleTableTitleVisibility, editingTableName, setEditingTableName,
    tableNameDraft, setTableNameDraft, renamingTable, tableNameInputRef, captureTableTitleCaret,
    commitTableTitle, beginEditTableTitle } = useTableTitle({ session: tableSession, filePath: currentFilePath,
      setFilePath: setCurrentFilePath, notebookPath, editable, onFilePathChange });
  /** 「添加视图」的向导状态机（类型 → 选字段 → 保存），收敛成一个对象。 */
  const viewWizard = useViewAddWizard({ onClose: () => { void closeViewManagement(); } });
  /** 建视图流程只读这三项；改名/打开等动作都走 `viewWizard`。 */
  const { pendingType: pendingViewType, configuringViewId } = viewWizard;
  const [headerMenuFieldId, setHeaderMenuFieldId] = useState<string | null>(null);
  const [fieldPanelHeaderId, setFieldPanelHeaderId] = useState<string | null>(null);
  const [pendingKanbanOption, setPendingKanbanOption] = useState<TableFieldOption | null>(null);
  const [matchingOpen, setMatchingOpen] = useState(false);
  const [datasetFilterOpen, setDatasetFilterOpen] = useState(false);
  const previousDatasetMenuOpenRef = useRef(matchingOpen);
  useEffect(() => {
    if (previousDatasetMenuOpenRef.current === matchingOpen) return;
    previousDatasetMenuOpenRef.current = matchingOpen;
    onDatasetFilterOpenChange?.(matchingOpen);
  }, [matchingOpen, onDatasetFilterOpenChange]);
  useEffect(() => subscribeCollectionDatasetFilter(currentFilePath, 'notes', () => {
    setMatchingOpen(true);
    setDatasetFilterOpen(true);
  }), [currentFilePath]);
  useImperativeHandle(panelControlsRef, () => ({ openFieldManager() {
    setHeaderMenuFieldId(null); setFieldPanelHeaderId(null); setDatasetFilterOpen(false); setMatchingOpen(true);
  } }), []);
  const [galleryPage, setGalleryPage] = useState(0);
  const [galleryVisibleRecordIds, setGalleryVisibleRecordIds] = useState<string[]>([]);
  const recordsScrollerRef = useRef<HTMLDivElement | null>(null);
  const [recordsScroller, setRecordsScroller] = useState<HTMLDivElement | null>(null);
  const setRecordsScrollerRef = useCallback((element: HTMLDivElement | null) => {
    recordsScrollerRef.current = element;
    setRecordsScroller(element);
  }, []);
  const tableDropAreaRef = useRef<HTMLDivElement | null>(null);
  const tableDropTargetId = useId();
  const [selectedTableRecordIds, setSelectedTableRecordIds] = useState<Set<string>>(() => new Set());
  const selectedTableRecordIdsRef = useRef(selectedTableRecordIds);
  selectedTableRecordIdsRef.current = selectedTableRecordIds;
  const [pendingSortedRowReorder, setPendingSortedRowReorder] = useState<{
    recordId: string;
    beforeRecordId: string | null;
    viewId: string | null;
  } | null>(null);
  const { cellStatusesByRecord, updateCell, flush: flushCells } = useTableCellWriter({
    enabled: Boolean(document) && !saving && editable,
    loadGeneration,
    notebookPath,
    loadSequenceRef,
    setNotes,
    pendingNotePropertiesRef,
  });
  const cellSaveStatuses = [...cellStatusesByRecord.values()].flatMap((statuses) => [...statuses.values()]);
  const hasSaveError = saveFailed || cellSaveStatuses.some((status) => status.error);
  const isSaving = saving || renamingTable || cellSaveStatuses.some((status) => status.saving);
  const [showSavedStatus, setShowSavedStatus] = useState(false);
  const wasSavingRef = useRef(isSaving);
  useEffect(() => {
    if (isSaving) {
      wasSavingRef.current = true;
      setShowSavedStatus(false);
      return;
    }
    const wasSaving = wasSavingRef.current;
    wasSavingRef.current = false;
    if (!wasSaving || hasSaveError) {
      if (hasSaveError) setShowSavedStatus(false);
      return;
    }
    setShowSavedStatus(true);
    const timer = window.setTimeout(() => setShowSavedStatus(false), 1000);
    return () => window.clearTimeout(timer);
  }, [hasSaveError, isSaving]);
  useEffect(() => {
    onSurfaceLifecycleReady?.({ status: 'ready', flush: async () => {
      const [sessionSaved, cellsSaved] = await Promise.all([flushSession(), flushCells()]);
      return sessionSaved && cellsSaved;
    } });
    return () => onSurfaceLifecycleReady?.(null);
  }, [flushCells, flushSession, onSurfaceLifecycleReady]);
  const onRemoveReferenceRef = useRef(onRemoveReference);
  onRemoveReferenceRef.current = onRemoveReference;
  const removeReferenceForPresentation = useCallback(() => { onRemoveReferenceRef.current?.(); }, []);
  const hasRemoveReference = Boolean(onRemoveReference);
  useEffect(() => {
    if (!reportPresentation) return;
    const title = document ? collectionDisplayName(currentFilePath, document.collection.placement) : displayTitleFromFilename(currentFilePath);
    if (loadError) {
      const actions = [
        { id: 'retry', label: { key: 'error.retry' }, enabled: true, run: () => load() },
        ...(embeddedInEditor && hasRemoveReference ? [{
          id: 'remove-reference', label: { key: 'multidimensionalTable.removeReference' }, enabled: editable,
          run: removeReferenceForPresentation,
        }] : !embeddedInEditor && document?.collection.placement !== 'folder' ? [{
          id: 'delete-table', label: { key: 'multidimensionalTable.deleteTableFile' }, enabled: editable,
          run: () => { window.dispatchEvent(new CustomEvent('flowix:request-delete-external-file', { detail: { filePath: currentFilePath, notebookPath } })); },
        }] : []),
      ];
      reportPresentation({ title, state: {
        status: 'error',
        message: { key: 'errors.friendly.tableLoad' },
        actions,
      } });
    } else if (!document) {
      reportPresentation({ title, state: {
        status: 'loading', loadingMode: 'blocking', retainContent: true,
      } });
    } else if (expectedCollectionId && document.collection.id !== expectedCollectionId) {
      reportPresentation({ title, state: {
        status: 'unavailable', reason: 'stale-context',
        message: { key: 'multidimensionalTable.referenceIdentityChanged' },
        actions: embeddedInEditor && hasRemoveReference ? [{
          id: 'remove-reference', label: { key: 'multidimensionalTable.removeReference' }, enabled: editable,
          run: removeReferenceForPresentation,
        }] : [],
      } });
    } else {
      reportPresentation({ title, state: { status: 'ready' } });
    }
  }, [currentFilePath, document, editable, embeddedInEditor, expectedCollectionId, hasRemoveReference, load, loadError, notebookPath, removeReferenceForPresentation, reportPresentation]);

  const [autoOpenPrimaryRecordId, setAutoOpenPrimaryRecordId] = useState<string | null>(null);

  useEffect(() => {
    setGalleryPage(0);
  }, [loadGeneration]);

  const noteField = document?.dataset.schema.fields[0];
  const noteByKey = useMemo(() => new Map(notes.map((note) => [note.relativePath.replace(/\\/g, '/'), note])), [notes]);
  const calendarController = useCalendarController({ document, activeView, editable, saving, save });
  const {
    dateFieldId: calendarDateFieldId,
    dateMetadata: calendarDateMetadata,
    weekStart: calendarWeekStart,
    isReadOnly: calendarReadOnly,
    updateWeekStart: updateCalendarWeekStart,
    updateDateField: updateCalendarDateField,
    addDialog: calendarAddDialog,
    openAddDialog: openCalendarAddDialog,
    closeAddDialog: closeCalendarAddPopover,
    setAddDialogOpen: setCalendarAddOpen,
    setTitle: setCalendarAddTitle,
  } = calendarController;
  const calendarField = calendarDateFieldId && !calendarDateMetadata
    ? document?.dataset.schema.fields.find((field) => field.id === calendarDateFieldId) ?? builtinPresetTableField(calendarDateFieldId) ?? undefined
    : undefined;
  const { open: calendarAddOpen, anchorRect: calendarAddAnchorRect, date: calendarAddDate, title: calendarAddTitle } = calendarAddDialog;
  const calendarCreateFields = useMemo(() => {
    if (!document) return [];
    const schemaFields = [...document.dataset.schema.fields];
    for (const fieldId of document.dataset.schema.preset_fields) {
      const presetField = builtinPresetTableField(fieldId);
      if (presetField && !schemaFields.some((field) => field.id === presetField.id)) schemaFields.push(presetField);
    }
    return sortFields(schemaFields.filter(isCalendarCreateWritableField), (field) => field.id, document.dataset.schema.field_order);
  }, [document]);


  const noteForRecord = useCallback((record: TableRecord) => {
    const key = noteKeyForRecord(record);
    return key ? noteByKey.get(key.replace(/\\/g, '/')) : undefined;
  }, [noteByKey]);
  const calendarNoteColorForRecord = useCallback((record: TableRecord) => {
    const color = noteForRecord(record)?.colors[0];
    return color ? NOTE_COLOR_HEX[color] : undefined;
  }, [noteForRecord]);
  const noteIconForRecord = useCallback((record: TableRecord) => noteForRecord(record)?.icon ?? null, [noteForRecord]);
  const noteStatusForRecord = useCallback((record: TableRecord) => {
    const noteKey = noteKeyForRecord(record);
    const note = noteKey ? noteByKey.get(noteKey.replace(/\\/g, '/')) : undefined;
    return !noteKey ? 'draft' as const : note ? 'linked' as const : notesLoadError ? 'unknown' as const : 'missing' as const;
  }, [noteByKey, notesLoadError]);
  const { conditionRecords, conditionRecordIds, datasetRecords, visibleRecords } = useTableRecords({
    document, notes, fields: collectionFilterFields, view: activeView, noteForRecord,
  });
  const unlinkedTableNotes = useMemo(() => document ? findUnlinkedTableNotes(document, datasetRecords, notes) : [], [document, datasetRecords, notes]);
  const missingTableRecords = useMemo(() => {
    const paths = new Set(notes.map((note) => note.relativePath.replace(/\\/g, '/')));
    return document?.dataset.records.include.filter((record) => record.note_path && isTableDatabaseNote(document, record.note_path) && !paths.has(record.note_path.replace(/\\/g, '/'))) ?? [];
  }, [document, notes]);
  const restoreUnlinkedNote = useCallback(async (note: NoteEntry, recordId?: string) => {
    if (!document || !editable || saving || !tableSession.canRepairReferences) return;
    const path = note.relativePath.replace(/\\/g, '/');
    if (document.dataset.records.include.some((record) => record.note_path.replace(/\\/g, '/') === path)) return;
    const existing = recordId ? missingTableRecords.find((record) => record.id === recordId) : undefined;
    if (recordId && !existing) return;
    const newFile = notebookPath && joinNotebookMemoPath(notebookPath, path);
    const oldFile = existing && notebookPath ? joinNotebookMemoPath(notebookPath, existing.note_path) : null;
    if (!newFile || (existing && !oldFile)) return;
    try {
      if (await notesClient.pathStatus(newFile) !== 'present') {
        toast.error('笔记文件已不存在，请刷新后重试');
        return;
      }
      if (oldFile && await notesClient.pathStatus(oldFile) !== 'missing') {
        toast.error('原笔记仍然存在，无法替换关联；请刷新笔记索引');
        return;
      }
    } catch {
      toast.error('无法确认笔记文件状态，请稍后重试');
      return;
    }
    const record = { id: existing?.id ?? `rec_${createUuidV7()}`, note_path: path, updated_at: new Date().toISOString() };
    const include = existing ? document.dataset.records.include.map((item) => item.id === existing.id ? record : item) : [...document.dataset.records.include, record];
    const saved = await save({ ...document, collection: reviseCollection(document.collection), dataset: { ...document.dataset,
      records: { ...document.dataset.records, include } } });
    if (saved && notesLoadError) await load();
  }, [document, editable, load, missingTableRecords, notebookPath, notesLoadError, save, saving, tableSession.canRepairReferences]);
  useEffect(() => {
    const visibleIds = new Set(visibleRecords.map((record) => record.id));
    for (const record of datasetRecords) if (!record.note_path) visibleIds.add(record.id);
    setSelectedTableRecordIds((current) => {
      if ([...current].every((id) => visibleIds.has(id))) return current;
      return new Set([...current].filter((id) => visibleIds.has(id)));
    });
  }, [datasetRecords, visibleRecords]);
  const revealScope = useMemo(() => ({ viewId: activeViewId, generation: loadGeneration }), [activeViewId, loadGeneration]);
  const revealScopeRef = useRef(revealScope);
  revealScopeRef.current = revealScope;
  const [newNotePosition, setNewNotePosition] = useState<{
    path: string;
    viewId: string | null;
    generation: number;
    revealed: boolean;
  } | null>(null);
  const positionedRecord = useMemo(() => {
    if (!newNotePosition || newNotePosition.viewId !== activeViewId || newNotePosition.generation !== loadGeneration) return undefined;
    return visibleRecords.find((record) => noteKeyForRecord(record) === newNotePosition.path);
  }, [activeViewId, loadGeneration, newNotePosition, visibleRecords]);
  const revealRecordId = newNotePosition?.revealed ? undefined : positionedRecord?.id;
  const scrollToNewNote = useRecordRevealScroll(revealRecordId);
  const finishNoteReveal = useCallback(() => {
    setNewNotePosition((current) => current && activeView?.layout === 'calendar' ? { ...current, revealed: true } : null);
  }, [activeView?.layout]);
  useEffect(() => {
    setNewNotePosition((current) => current?.viewId === activeViewId && current.generation === loadGeneration ? current : null);
  }, [activeViewId, loadGeneration]);
  useEffect(() => {
    if (!newNotePosition || positionedRecord || !noteByKey.has(newNotePosition.path)) return;
    if (document?.dataset.records.include.some((record) => noteKeyForRecord(record) === newNotePosition.path)) {
      setNewNotePosition(null);
    }
  }, [document, newNotePosition, noteByKey, positionedRecord]);
  const [manualTableLoading, setManualTableLoading] = useState(false);
  useEffect(() => { setManualTableLoading(false); }, [loadGeneration, activeViewId]);
  const groupPreviewIds = useMemo(() => {
    if ((!embeddedInEditor && !manualTableLoading) || !tableGroupField) return undefined;
    const groups = groupTableRecordIndexes(visibleRecords, (record) =>
      viewSortValue(tableGroupField, record, noteForRecord(record), collectionFilterFields));
    return groups.filter((group) => group.indexes[0] >= tablePageSize)
      .slice(0, tablePageSize)
      .map((group) => visibleRecords[group.indexes[0]].id);
  }, [embeddedInEditor, manualTableLoading, tableGroupField, visibleRecords, noteForRecord, collectionFilterFields, tablePageSize]);
  const { setPage: setTablePage, setPinnedIds: setPinnedTableRecordIds,
    setPendingRecordId: setPendingPagedRecordId, currentPage,
    visibleRecords: visibleTableRecords, nextRecordId: nextTableRecordId, nextPageRecordCount } = useTableRecordWindow({
    records: visibleRecords, datasetRecords, previewIds: groupPreviewIds, pageSize: tablePageSize, embedded: embeddedInEditor || manualTableLoading,
    layout: activeView?.layout, viewId: activeViewId, loadGeneration,
  });
  const tableElementRef = useRef<HTMLTableElement | null>(null);
  const tableBodyRef = useRef<HTMLTableSectionElement | null>(null);
  const virtualTable = !embeddedInEditor && !manualTableLoading && activeView?.layout === 'table';
  const [pendingVirtualRecordId, setPendingVirtualRecordId] = useState<string | null>(null);
  useEffect(() => { setPendingVirtualRecordId(null); }, [loadGeneration, activeViewId, virtualTable]);
  const setPendingTablePageRecordId = useCallback((id: string | null) => {
    if (virtualTable) setPendingVirtualRecordId(id);
    else setPendingPagedRecordId(id);
  }, [setPendingPagedRecordId, virtualTable]);
  const tableRecords = useMemo(() => {
    if (!virtualTable) return visibleTableRecords;
    const visibleIds = new Set(visibleRecords.map((record) => record.id));
    const drafts = datasetRecords.filter((record) => !record.note_path && !visibleIds.has(record.id));
    return drafts.length ? [...visibleRecords, ...drafts] : visibleRecords;
  }, [datasetRecords, virtualTable, visibleRecords, visibleTableRecords]);
  const { retainedIds: interactionIds, retain: retainTableRow } = useTableInteractionRetention(tableElementRef, `${loadGeneration}:${activeViewId}`);
  const saveFieldOrder = async (ids: string[]) => {
    const current = latestDocumentRef.current;
    if (!current || !editable || saving) return;
    const currentIds = current.dataset.schema.field_order;
    if (ids.length !== currentIds.length || new Set(ids).size !== currentIds.length || ids.some((id) => !currentIds.includes(id))) {
      toast.warning(t('errors.ui.fieldOrderChanged'));
      return;
    }
    await save({ ...current, collection: reviseCollection(current.collection),
      dataset: { ...current.dataset, schema: { ...current.dataset.schema, field_order: ids } } });
  };
  const columnDrag = useTableColumnDrag({
    tableRef: tableElementRef,
    scrollerRef: recordsScrollerRef,
    ids: document?.dataset.schema.field_order ?? [],
    primaryId: document?.dataset.schema.primary_field_id,
    disabled: !editable || saving || activeView?.layout !== 'table',
    onStart: () => setHeaderMenuFieldId(null),
    onReorder: saveFieldOrder,
  });
  const columnSizingRecords = tableRecords;
  const autoColumnValueCache = useMemo(() => new AutoColumnValueCache(), []);
  const autoSizedColumns = useMemo<AutoColumnContent[]>(() => computeAutoSizedColumns({
    document,
    activeView,
    columnSizingRecords,
    noteForRecord,
    notebookPath,
    propertyFields,
    conditionRecordIds,
    t,
    cache: autoColumnValueCache,
  }), [autoColumnValueCache, conditionRecordIds, document, activeView, columnSizingRecords, noteForRecord, notebookPath, propertyFields, t]);
  const autoColumnWidths = useAutoContentColumnWidths(tableElementRef, autoSizedColumns);
  const secondaryViewRecords = useMemo(() => activeView?.layout === 'table'
    ? visibleRecords
    : visibleRecords.filter((record) => record.note_path.trim().length > 0), [activeView?.layout, visibleRecords]);
  useEffect(() => {
    setGalleryPage(0);
  }, [activeViewId, embeddedInEditor]);

  const {
    rowActionRecordId, setRowActionRecordId,
    addDraftRecordAndOpenNoteEditor,
    applyCalendarDateToNote,
    createNoteInNotebook,
    createAndLinkRecordNote,
    renameLinkedNote,
    cleanMissingRecord,
    deleteRecord,
    updateRecordField,
    selectImageForCell,
    createBlankNote: createBlankNoteBase,
    requestDeleteLinkedNote,
    requestDeleteTableRows,
    deleteTableRow,
  } = useTableNoteLinking({
    session: { document, saving, setSaving, save, loadSequenceRef, isCurrentSession, resolvedNotebookId, setNotes, reportSaveFailure, requestTableSync: tableSession.requestTableSync, requestTableReload: tableSession.requestTableReload, acceptContent: tableSession.acceptContent },
    noteField,
    editable, notebookPath, notebookId,
    visibleRecords,
    noteForRecord, setPendingTablePageRecordId, setAutoOpenPrimaryRecordId: (id) => {
      setAutoOpenPrimaryRecordId(id);
      if ((embeddedInEditor || manualTableLoading) && id) setPinnedTableRecordIds((current) => [...current, id]);
    }, updateCell,
  });
  const [pendingTableRenames, setPendingTableRenames] = useState<Record<string, { oldPath: string; title: string }>>({});
  useEffect(() => {
    setPendingTableRenames((current) => {
      const entries = Object.entries(current).filter(([, pending]) => noteByKey.has(pending.oldPath.replace(/\\/g, '/')));
      return entries.length === Object.keys(current).length ? current : Object.fromEntries(entries);
    });
  }, [noteByKey, pendingTableRenames]);
  const renameTableNote = useCallback(async (recordId: string, note: NoteEntry, title: string) => {
    setPendingTableRenames((current) => ({ ...current, [recordId]: { oldPath: note.relativePath, title } }));
    try {
      const result = await renameLinkedNote(recordId, note, title);
      setPendingTableRenames((current) => {
        if (current[recordId]?.oldPath !== note.relativePath) return current;
        const next = { ...current };
        if (result?.relativePath !== note.relativePath && result) next[recordId] = { oldPath: note.relativePath, title: displayTitleFromFilename(result.relativePath) };
        else delete next[recordId];
        return next;
      });
      return result;
    } catch (error) {
      setPendingTableRenames((current) => { const next = { ...current }; delete next[recordId]; return next; });
      throw error;
    }
  }, [renameLinkedNote]);
  const galleryPageCount = Math.max(1, Math.ceil(secondaryViewRecords.length / galleryPageSize));
  const galleryCurrentPage = Math.min(galleryPage, galleryPageCount - 1);
  const explicitTableRecordIds = useMemo(() => new Set(document?.dataset.records.include.map((record) => record.id) ?? []), [document]);
  const reorderableTableRecordIds = useMemo(() => tableRecords
    .filter((record) => explicitTableRecordIds.has(record.id))
    .map((record) => record.id), [explicitTableRecordIds, tableRecords]);
  const {
    tableDropPreview,
    previewExternalGalleryDrop,
    addExternalNotesToGallery,
    addExternalNotesToCalendar,
  } = useTableNoteDrop({
    session: { document, saving, setSaving, save, loadSequenceRef, isCurrentSession, resolvedNotebookId, notes, setNotes },
    noteField, editable, notebookPath, activeView: activeView ?? null, conditionRecords, collectionFilterFields,
    noteForRecord, applyCalendarDateToNote, calendarDateFieldId, calendarField, datasetRecords,
    embeddedInEditor, galleryPaged: true, tablePageSize, galleryPageSize, currentPage,
    virtualTable, tableRecords, tableScrollRoot: pageScroll ? collectionScrollRoot : recordsScroller,
    nextTableRecordId, recordsScrollerRef, tableDropAreaRef, tableDropTargetId,
    setTablePage, setGalleryPage,
  });
  const reorderTableRecord = useCallback(async (recordId: string, beforeRecordId: string | null, clearSort: boolean) => {
    const current = latestDocumentRef.current;
    const view = current?.views.items.find((item) => item.id === activeViewId && item.layout === 'table');
    if (!current || !view || !editable || saving) return false;
    const reorderedRecords = reorderExplicitTableRecords(current.dataset.records.include, recordId, beforeRecordId);
    if (!reorderedRecords) return false;
    const orderChanged = reorderedRecords.some((record, index) => record.id !== current.dataset.records.include[index]?.id);
    const clearCurrentViewSort = clearSort && view.sort.length > 0;
    if (!orderChanged && !clearCurrentViewSort) return false;

    const sequence = loadSequenceRef.current;
    const next: MultidimensionalTableDocument = {
      ...current,
      collection: reviseCollection(current.collection),
      dataset: { ...current.dataset, records: { ...current.dataset.records, include: reorderedRecords } },
      ...(clearCurrentViewSort ? { views: { ...current.views, items: current.views.items.map((item) => item.id === view.id
        ? { ...item, sort: [] } : item) } } : {}),
    };
    const saved = await save(next, false, sequence);
    if (saved && clearCurrentViewSort && isCurrentSession(sequence)) setPendingTablePageRecordId(recordId);
    return saved;
  }, [activeViewId, editable, isCurrentSession, loadSequenceRef, save, saving, setPendingTablePageRecordId]);
  const confirmSortedRowReorder = useCallback(() => {
    const pending = pendingSortedRowReorder;
    setPendingSortedRowReorder(null);
    if (!pending?.viewId || activeViewId !== pending.viewId) return;
    const currentView = latestDocumentRef.current?.views.items.find((view) => view.id === pending.viewId && view.layout === 'table');
    if (!currentView?.sort.length) return;
    void reorderTableRecord(pending.recordId, pending.beforeRecordId, true).catch(() => undefined);
  }, [activeViewId, pendingSortedRowReorder, reorderTableRecord]);
  const verticalScrollerRef = useRef<HTMLDivElement | null>(null);
  verticalScrollerRef.current = pageScroll ? collectionScrollRoot : recordsScroller;
  const rowDrag = useTableRowDrag({
    tableRef: tableElementRef,
    scrollerRef: verticalScrollerRef,
    recordIds: reorderableTableRecordIds,
    viewId: activeView?.layout === 'table' ? activeView.id : null,
    nextRecordId: virtualTable ? null : nextTableRecordId && explicitTableRecordIds.has(nextTableRecordId) ? nextTableRecordId : null,
    disabled: !editable || saving || activeView?.layout !== 'table' || Boolean(tableDropPreview) || Boolean(tableGroupField),
    sorted: Boolean(activeView?.sort.length),
    requestClearSortConfirmation: (request) => setPendingSortedRowReorder(request),
    onReorder: reorderTableRecord,
  });
  const renderedTableRecords = tableDropPreview?.records ?? tableRecords;
  const { groups: tableGroups, segments: groupedSegments } = useTableGroupedRecords({
    groupField: tableGroupField, embedded: embeddedInEditor || manualTableLoading, visibleRecords, renderedRecords: renderedTableRecords,
    collapsed: collapsedGroups, fields: collectionFilterFields, noteForRecord,
  });
  const autoOpenGroupRowId = useMemo(() => groupedSegments?.find((item) => item.type === 'row' && item.recordId === autoOpenPrimaryRecordId)?.id, [groupedSegments, autoOpenPrimaryRecordId]);
  const virtualRecordIds = useMemo(() => groupedSegments ? groupedSegments.map((item) => item.id) : renderedTableRecords.map((record) => record.id), [groupedSegments, renderedTableRecords]);
  const retainedTableIds = useMemo(() => {
    const recordIds = new Set([...interactionIds, ...(rowDrag.draggedId ? [rowDrag.draggedId] : []),
      ...(autoOpenPrimaryRecordId ? [autoOpenPrimaryRecordId] : []), ...(revealRecordId ? [revealRecordId] : []), ...cellStatusesByRecord.keys()]);
    return groupedSegments ? groupedSegments.flatMap((item) => item.type === 'row' && recordIds.has(item.recordId) ? [item.id] : []) : [...recordIds];
  }, [groupedSegments, interactionIds, rowDrag.draggedId, autoOpenPrimaryRecordId, revealRecordId, cellStatusesByRecord]);
  const tableWindow = useTableVirtualWindow({ ids: virtualRecordIds, scrollRoot: verticalScrollerRef.current,
    bodyRef: tableBodyRef, enabled: virtualTable, retainedIds: retainedTableIds });
  const { scrollToRecord, remeasure } = tableWindow;
  const rowMeasurementKey = JSON.stringify([columnStyles, columnResizePreview, autoColumnWidths, valueTypography]);
  useEffect(() => {
    if (!virtualTable) return;
    // Column resizing may emit many previews; invalidate offscreen heights once
    // it settles and preserve the visible row via the virtualizer's anchor.
    const timer = window.setTimeout(remeasure, 150);
    return () => window.clearTimeout(timer);
  }, [remeasure, rowMeasurementKey, virtualTable]);
  useEffect(() => {
    if (!virtualTable || !window.document.fonts) return;
    window.document.fonts.addEventListener('loadingdone', remeasure);
    return () => window.document.fonts.removeEventListener('loadingdone', remeasure);
  }, [remeasure, virtualTable]);
  useEffect(() => {
    const recordId = pendingVirtualRecordId ?? autoOpenPrimaryRecordId;
    if (!recordId) return;
    if (tableGroups) {
      const group = tableGroups.find((item) => item.records.some((record) => record.id === recordId));
      if (!group) return;
      if (collapsedGroups.has(group.label)) {
        setCollapsedGroups((current) => { const next = new Set(current); next.delete(group.label); return next; });
        return;
      }
      if (!virtualTable) return;
      const item = groupedSegments?.find((segment) => segment.type === 'row' && segment.recordId === recordId);
      if (item && scrollToRecord(item.id) && pendingVirtualRecordId === recordId) setPendingVirtualRecordId(null);
    } else if (virtualTable && scrollToRecord(recordId) && pendingVirtualRecordId === recordId) setPendingVirtualRecordId(null);
  }, [virtualTable, pendingVirtualRecordId, autoOpenPrimaryRecordId, tableGroups, groupedSegments, collapsedGroups, scrollToRecord]);
  const renderedTableRecordIds = useMemo(() => new Set(renderedTableRecords.map((record) => record.id)), [renderedTableRecords]);
  const selectedRenderedRecordCount = useMemo(() => {
    let count = 0;
    for (const id of selectedTableRecordIds) if (renderedTableRecordIds.has(id)) count += 1;
    return count;
  }, [renderedTableRecordIds, selectedTableRecordIds]);
  const visibleGalleryRecords = useMemo(() => secondaryViewRecords.slice(
    0, (galleryCurrentPage + 1) * galleryPageSize,
  ), [secondaryViewRecords, galleryCurrentPage, galleryPageSize]);
  const nextGalleryPageRecordCount = Math.min(galleryPageSize, Math.max(0, secondaryViewRecords.length - visibleGalleryRecords.length));
  const galleryImageRecords = useMemo(() => {
    const visibleIds = new Set(galleryVisibleRecordIds);
    return secondaryViewRecords.filter((record) => visibleIds.has(record.id));
  }, [galleryVisibleRecordIds, secondaryViewRecords]);
  const onGalleryWindowChange = useCallback((ids: string[]) => {
    setGalleryVisibleRecordIds((current) => current.length === ids.length && current.every((id, index) => id === ids[index]) ? current : ids);
  }, []);

  const {
    newFieldOpen, setNewFieldOpen,
    newFieldAnchor, setNewFieldAnchor,
    newFieldPropertyKey, setNewFieldPropertyKey,
    newFieldType, setNewFieldType,
    newFieldScoreDisplay, setNewFieldScoreDisplay,
    newFieldTypeMenuOpen, setNewFieldTypeMenuOpen,
    newFieldPresetMenuOpen, setNewFieldPresetMenuOpen,
    datasetPresetMenuOpen, setDatasetPresetMenuOpen,
    newFieldOptions, setNewFieldOptions,
    skipNewFieldSaveOnCloseRef,
    pendingDeleteTarget, setPendingDeleteTarget,
    pendingDeleteTableCount,
    deletingFieldBusy,
    addField,
    removePreset,
    deleteBuiltinField,
    queueHeaderFieldEdits,
    changeFieldType,
    applyFieldPreset,
    deleteField,
    confirmDeleteField,
    openNewFieldEditor,
  } = useTableFieldEdits({
    session: { document, saving, setSaving, save, loadSequenceRef, isCurrentSession, resolvedNotebookId, setNotes, reportSaveFailure, pendingNotePropertiesRef },
    notebookPath, propertyFields, datasetRecords, notesLoadError, noteForRecord, activeViewId,
  });
  const {
    calendarPendingCreatedNoteRef,
    calendarCursor, setCalendarCursor,
    calendarCreatePropertyValues, setCalendarCreatePropertyValues,
    calendarEditingRecord, setCalendarEditingRecord,
    calendarDays,
    openCalendarNotePopover,
    closeCalendarNoteDialog,
    createCalendarNote,
    openCalendarEditPopover,
    saveCalendarNoteEdit,
  } = useTableCalendarNotes({
    session: { document, saving, setSaving, save, loadSequenceRef, isCurrentSession, resolvedNotebookId, setNotes, reportSaveFailure },
    editable, notebookPath,
    calendar: { dateFieldId: calendarDateFieldId, dateMetadata: calendarDateMetadata, openAddDialog: openCalendarAddDialog, closeAddDialog: closeCalendarAddPopover, setTitle: setCalendarAddTitle, addDialog: calendarAddDialog },
    noteField, calendarWeekStart, calendarField, calendarCreateFields, visibleRecords, noteForRecord,
    applyCalendarDateToNote, createNoteInNotebook, renameLinkedNote,
  });
  const imageReferences = useMemo(() => {
    if (!document) return [];
    const active = resolveTableView(document, activeViewId ?? initialViewId);
    if (active?.layout !== 'table' && active?.layout !== 'gallery') return [];
    const visibleFields = visibleFieldIds(active);
    const imageFields = document.dataset.schema.fields.filter((field) => field.type === 'Image'
      && (active.layout === 'table' || visibleFields.includes(field.id)));
    const viewRecords = active.layout === 'gallery' ? galleryImageRecords : virtualTable
      ? tableWindow.segments.flatMap((segment) => {
        if (segment.type !== 'row') return [];
        const item = groupedSegments?.[segment.index];
        const record = groupedSegments ? item?.type === 'row' ? renderedTableRecords[item.index] : undefined : renderedTableRecords[segment.index];
        return record ? [record] : [];
      })
      : tableRecords;
    return viewRecords.flatMap((record) => {
      const noteKey = noteKeyForRecord(record);
      const note = noteKey ? noteByKey.get(noteKey) : undefined;
      return imageFields.flatMap((field) =>
        imagePaths(notePropertyEditorValue(note, field)).map((path) => ({ key: `${record.id}:${field.id}:${path}`, path })));
    });
  }, [activeViewId, initialViewId, document, noteByKey, galleryImageRecords, tableRecords, virtualTable, groupedSegments, tableWindow.segments, renderedTableRecords]);

  const { urls: imageUrls, statuses: imageStatuses, retry: retryTableImage } = useTableImages(imageReferences, notebookPath, loadGeneration);

  const saveAutoCollectCondition = useCallback(async (field: TableField, condition: TableAutoCollectCondition): Promise<boolean> => {
    if (!document || saving || field.type !== 'primary') return false;
    if (!canEditTableAutoCollectFilter(document)) {
      toast.error(t('errors.ui.unsupportedRules'));
      return false;
    }
    const previous = tableAutoCollectConfig(document);
    const nextCondition = normalizeNoteFilterCondition({
      ...condition,
      path: condition.path === undefined ? previous?.condition.path ?? null : condition.path,
    });
    const hasPropertyCriteria = Boolean(nextCondition.property_conditions?.length);
    const hasFileCriteria = Boolean(nextCondition.file_condition?.file_name_contains || nextCondition.file_condition?.file_type);
    const path = nextCondition.path;
    const hasActiveCriteria = hasFileCriteria || hasPropertyCriteria || path !== null;
    if (previous && hasActiveCriteria && JSON.stringify(previous.condition) === JSON.stringify(nextCondition)) return true;
    if (!previous && !hasActiveCriteria && document.dataset.filter == null) return true;
    const nextAutoCollect: TableAutoCollectConfig | null = hasActiveCriteria
      ? {
        condition: nextCondition,
      }
      : null;
    const next = { ...withTableAutoCollect(document, nextAutoCollect), collection: reviseCollection(document.collection) };
    return save(next);
  }, [document, save, saving, t]);

  const saveAutoCollectPath = useCallback(async (path: string | null): Promise<boolean> => {
    if (!document || saving) return false;
    if (document.collection.placement === 'folder') return false;
    if (!canEditTableAutoCollectFilter(document)) {
      toast.error(t('errors.ui.unsupportedRules'));
      return false;
    }
    const previous = tableAutoCollectConfig(document);
    const nextPath = path === null ? '' : path.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') || null;
    if ((previous?.condition.path ?? null) === nextPath) return true;
    const condition = normalizeNoteFilterCondition({
      ...(previous?.condition ?? {}),
      path: nextPath,
    });
    const hasConditions = Boolean(condition.property_conditions?.length
      || condition.file_condition?.file_name_contains?.trim()
      || condition.file_condition?.file_type);
    const next = withTableAutoCollect(document, nextPath !== null || hasConditions ? { condition } : null);
    return save({ ...next, collection: reviseCollection(document.collection) });
  }, [document, save, saving, t]);

  const retryNoteLookup = useCallback(() => { void load(); }, [load]);
  const displayFieldValue = useCallback((record: TableRecord, field: TableField): string => (
    displayTableFieldValue(record, field, noteForRecord(record), Boolean(notesLoadError))
  ), [noteForRecord, notesLoadError]);



  const {
    selectViewField, createKanbanViewForStatus, chooseKanbanStatusField,
    createGalleryView, createDataTableView, toggleTableFieldVisibility,
    hideTableField, toggleColumnSort, createTableFieldOption,
  } = useTableStructureCommands({
    document, editable, saving, save, loadSequenceRef, isCurrentSession, activeViewId,
    latestDocumentRef, queueHeaderFieldEdits, viewWizard, pendingViewType, configuringViewId,
    activateView, setTablePage, t,
  });

  const handleAutoOpenHandled = useCallback(() => setAutoOpenPrimaryRecordId(null), []);

  const handleRowActionOpenChange = useCallback((open: boolean, recordId: string) => {
    setRowActionRecordId(open ? recordId : null);
  }, [setRowActionRecordId]);
  const handleDeleteRecord = useCallback((recordId: string) => {
    setRowActionRecordId(null);
    deleteRecord(recordId);
  }, [deleteRecord, setRowActionRecordId]);

  const handleRowContextMenu = useCallback((recordId: string) => {
    setSelectedTableRecordIds((current) => current.has(recordId) ? current : new Set([recordId]));
  }, []);
  const handleMissingNote = useCallback((record: TableRecord) => {
    void cleanMissingRecord(record);
  }, [cleanMissingRecord]);
  const toggleTableRecord = useCallback((recordId: string) => {
    setSelectedTableRecordIds((current) => {
      const next = new Set(current);
      if (next.has(recordId)) next.delete(recordId);
      else next.add(recordId);
      return next;
    });
  }, []);

  const toggleAllTableRecords = useCallback(() => {
    setSelectedTableRecordIds((current) => renderedTableRecords.length > 0 && renderedTableRecords.every((record) => current.has(record.id))
      ? new Set()
      : new Set(renderedTableRecords.map((record) => record.id)));
  }, [renderedTableRecords]);

  const hasSelectedRows = selectedTableRecordIds.size > 0;
  useEffect(() => {
    if (!hasSelectedRows) return;
    const clearSelectionOnOtherArea = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest('.multidimensional-table__row-context-menu')) return;
      const table = tableElementRef.current;
      const selectionControl = target.closest('.multidimensional-table__row-selection-checkbox, .multidimensional-table__header-selection-control');
      if (table && selectionControl && table.contains(selectionControl)) return;
      const selectedRow = target.closest('tbody tr[data-selected="true"]');
      if (table && selectedRow && table.contains(selectedRow)) return;
      setSelectedTableRecordIds(new Set());
    };
    window.document.addEventListener('pointerdown', clearSelectionOnOtherArea, true);
    return () => window.document.removeEventListener('pointerdown', clearSelectionOnOtherArea, true);
  }, [hasSelectedRows]);

  const handleDeleteTableRow = useCallback((recordId: string) => {
    const selection = selectedTableRecordIdsRef.current;
    if (selection.has(recordId) && selection.size > 1) {
      const selected = datasetRecords.filter((record) => selection.has(record.id));
      if (selected.length > 1) {
        requestDeleteTableRows(selected, () => latestDocumentRef.current);
        return;
      }
    }
    setSelectedTableRecordIds((current) => {
      const next = new Set(current);
      next.delete(recordId);
      return next;
    });
    void deleteTableRow(recordId);
  }, [datasetRecords, deleteTableRow, requestDeleteTableRows]);

  const openLinkedNote = useCallback((note: NoteEntry) => {
    if (!notebookPath) return;
    const path = joinNotebookMemoPath(notebookPath, note.relativePath);
    if (path) void openSurfaceAtPosition({
      index: 1,
      target: { ...createFileBrowserTarget(path, notebookPath), notebookId: resolvedNotebookId },
    });
  }, [notebookPath, resolvedNotebookId]);
  const openLinkedRecord = useCallback((recordId: string) => {
    const record = visibleRecords.find((item) => item.id === recordId);
    const note = record ? noteForRecord(record) : undefined;
    if (note) openLinkedNote(note);
    else if (record?.note_path) void cleanMissingRecord(record);
  }, [cleanMissingRecord, noteForRecord, openLinkedNote, visibleRecords]);

  /** 列表区域右键菜单（新建笔记 / 导入笔记 .md）：行为都在 `useTableAreaNotes` 里。 */
  const { areaMenuItems } = useTableAreaNotes({
    session: tableSession, editable, saving, notebookPath, noteField,
    datasetRecords, noteForRecord,
    createBlankNote: async (title) => {
      const created = await createBlankNoteBase(title);
      if (!created || revealScopeRef.current !== revealScope) return;
      if (activeView?.layout === 'table' && created.recordId) setPendingTablePageRecordId(created.recordId);
      else setTablePage(0);
    },
  });

  const handleRecordsScroll = useCallback(() => {
    window.dispatchEvent(new Event('flowix:multidimensional-table-scroll'));
    setHeaderMenuFieldId(null);
    setNewFieldOpen(false);
    setNewFieldAnchor(null);
    setNewFieldTypeMenuOpen(false);
    setNewFieldPresetMenuOpen(false);
    setDatasetPresetMenuOpen(false);
    closeCalendarAddPopover();
  }, [closeCalendarAddPopover, setDatasetPresetMenuOpen, setNewFieldAnchor, setNewFieldOpen,
    setNewFieldPresetMenuOpen, setNewFieldTypeMenuOpen]);
  useEffect(() => {
    if (!pageScroll || activeView?.layout !== 'table' || !collectionScrollRoot) return;
    collectionScrollRoot.addEventListener('scroll', handleRecordsScroll, { passive: true });
    return () => collectionScrollRoot.removeEventListener('scroll', handleRecordsScroll);
  }, [activeView?.layout, collectionScrollRoot, handleRecordsScroll, pageScroll]);

  const groupFieldId = activeView?.layout === 'kanban' && typeof activeView.config.group_by === 'string' ? activeView.config.group_by : null;
  const groupField = groupFieldId ? document?.dataset.schema.fields.find((field) => field.id === groupFieldId) : undefined;
  const calendarDateFieldOptions = [
    ...NOTE_CALENDAR_DATE_FIELDS.map(({ id, label }) => ({ id, label, readOnly: true })),
    ...(document?.dataset.schema.preset_fields.includes(NOTE_CALENDAR_DATE_FIELD_ID) ? [{ id: NOTE_CALENDAR_DATE_FIELD_ID, label: '日期' }] : []),
    ...(document?.dataset.schema.fields.filter((field) => field.type === 'Date').map((field) => ({ id: field.id, label: fieldLabel(field, propertyFields, t) })) ?? []),
  ];






  const calendarGroups = useMemo(() => document && calendarDateFieldId
    ? groupRecordsByValue(secondaryViewRecords, (record) => {
      if (calendarDateMetadata) {
        const note = noteForRecord(record);
        return calendarDateKey(calendarDateTimeForTimestamp(note?.[calendarDateMetadata.timestamp]));
      }
      return calendarField ? calendarDateKey(notePropertyEditorValue(noteForRecord(record), calendarField)) : null;
    })
    : new Map<string, TableRecord[]>(), [calendarDateFieldId, calendarDateMetadata, calendarField, document, noteForRecord, secondaryViewRecords]);
  const addNoteAndReveal = async () => {
    const calendarDate = activeView?.layout === 'calendar' && calendarField?.type === 'Date' && calendarDateFieldId
      ? { viewId: activeView.id, fieldId: calendarDateFieldId, date: isoDate(new Date()) }
      : undefined;
    const created = await createBlankNoteBase('未命名笔记', calendarDate);
    if (created && revealScopeRef.current === revealScope) setNewNotePosition({
      path: created.entry.relativePath.replace(/\\/g, '/'),
      ...revealScope,
      revealed: false,
    });
  };

  const positionedCalendarDate = useMemo(() => {
    if (activeView?.layout !== 'calendar' || !positionedRecord) return undefined;
    for (const [date, records] of calendarGroups) {
      if (records.some((record) => record.id === positionedRecord.id)) return date;
    }
    return undefined;
  }, [activeView?.layout, calendarGroups, positionedRecord]);

  useEffect(() => {
    if (!revealRecordId || !recordsScroller || activeView?.layout === 'kanban') return;
    let attribute: string;
    switch (activeView?.layout) {
      case 'table': {
        const group = tableGroups?.find((item) => item.records.some((record) => record.id === revealRecordId));
        if (group && collapsedGroups.has(group.label)) {
          setCollapsedGroups((current) => {
            const next = new Set(current);
            next.delete(group.label);
            return next;
          });
          return;
        }
        if (!virtualTable && !renderedTableRecords.some((record) => record.id === revealRecordId)) {
          setPendingTablePageRecordId(revealRecordId);
          return;
        }
        attribute = 'data-table-record';
        break;
      }
      case 'gallery': {
        const index = secondaryViewRecords.findIndex((record) => record.id === revealRecordId);
        const page = Math.floor(index / galleryPageSize);
        if (page > galleryCurrentPage) {
          setGalleryPage(page);
          return;
        }
        attribute = 'data-gallery-record';
        break;
      }
      case 'calendar': {
        if (!positionedCalendarDate) return;
        const date = new Date(`${positionedCalendarDate}T00:00:00`);
        if (date.getMonth() !== calendarCursor.getMonth() || date.getFullYear() !== calendarCursor.getFullYear()) {
          setCalendarCursor(date);
          return;
        }
        attribute = 'data-calendar-record';
        break;
      }
      default: return;
    }
    const record = Array.from(recordsScroller.querySelectorAll<HTMLElement>(`[${attribute}]`))
      .find((element) => element.getAttribute(attribute) === revealRecordId);
    if (!record) return;
    const tableScrollRoot = activeView?.layout === 'table' ? (pageScroll ? collectionScrollRoot : recordsScroller) : null;
    if (activeView?.layout === 'table' && !tableScrollRoot) return;
    scrollToNewNote(record, finishNoteReveal, tableScrollRoot);
  }, [activeView?.layout, calendarCursor, collapsedGroups, collectionScrollRoot, finishNoteReveal, galleryCurrentPage, galleryPageSize,
    groupedSegments, pageScroll, positionedCalendarDate, recordsScroller, renderedTableRecords, revealRecordId, scrollToNewNote, secondaryViewRecords,
    setCalendarCursor, setPendingTablePageRecordId, tableGroups, tableWindow.segments, virtualTable]);

  const {
    kanbanGroups,
    addKanbanLane,
    reorderKanbanLane,
    addKanbanTask,
    addExternalNotesToKanban,
    dropKanbanRecord,
    renameKanbanRecord,
  } = useTableKanban({
    session: { document, saving, setSaving, save, loadSequenceRef, isCurrentSession, resolvedNotebookId, notes, setNotes, reportSaveFailure },
    noteField, editable, notebookPath, currentFilePath, groupField, datasetRecords, visibleRecords, secondaryViewRecords,
    noteForRecord, createNoteInNotebook, renameLinkedNote,
    setPendingKanbanOption, setMatchingOpen, setFieldPanelHeaderId,
  });
  // Keep row props stable when loading another batch or updating unrelated UI state.
  const tableViewFields = useMemo(() => {
    const fields = document?.dataset.schema.fields ?? [];
    return activeView?.layout === 'table'
      ? fields.filter((field) => field.id === document?.dataset.schema.primary_field_id
        || visibleFieldIds(activeView).includes(field.id))
      : fields;
  }, [document?.dataset.schema, activeView]);
  const visibleBuiltinFields = useMemo(() => activeView?.layout === 'table'
    ? BUILTIN_TABLE_FIELDS.filter((field) => visibleFieldIds(activeView).includes(field.id))
    : [], [activeView]);
  if (loadError) {
    if (reportPresentation) return null;
    return <TableLoadErrorScreen
      embeddedInEditor={embeddedInEditor}
      loadError={loadError}
      editable={editable}
      placement={document?.collection.placement}
      t={t}
      onReload={() => void load()}
      onRemoveReference={onRemoveReference}
      onDeleteFile={() => window.dispatchEvent(new CustomEvent('flowix:request-delete-external-file', { detail: { filePath: currentFilePath, notebookPath } }))}
    />;
  }
  if (!document) return <MultidimensionalTableLoadingSkeleton showSpinner={!reportPresentation} />;
  if (expectedCollectionId && document.collection.id !== expectedCollectionId) {
    if (reportPresentation) return null;
    return <TableIdentityMismatchScreen />;
  }

  const titleField = document.dataset.schema.fields.find((field) => field.id === document.dataset.schema.primary_field_id);
  const calendarTitleFieldId = activeView?.layout === 'calendar' ? activeView.config.title_field as string : document.dataset.schema.primary_field_id;
  const galleryFields = activeView?.layout === 'gallery'
    ? document.dataset.schema.fields.filter((field) => field.type !== 'primary'
      && visibleFieldIds(activeView).includes(field.id))
    : [];
  const { statusField, viewFieldChoices } = noteViewOptions(document, pendingViewType);
  const showAssociateNoteButton = canCreateRecords || showAssociateNoteAction;
  const tableDisplayName = collectionDisplayName(currentFilePath, document.collection.placement);
  const datasetTableViews = document.views.items.filter((view) => view.layout === 'table');
  const datasetFieldVisibilityButton = (fieldId: string, label: string, className = '') => (
    <DatasetFieldVisibilityButton
      fieldId={fieldId}
      label={label}
      className={className}
      state={datasetFieldVisibility(datasetTableViews, fieldId)}
      disabled={!editable || saving || datasetTableViews.length === 0}
      onToggle={(id) => void toggleTableFieldVisibility(id)}
    />
  );
  const presetAlreadyAdded = (preset: PropertyPreset) => tableFieldUsesPropertyKey(document, preset.key);
  const isSystemPresetField = (field: TableField) => tablePresets.system.some((preset) => preset.id === field.id);
  const storedAutoCollectConfig = tableAutoCollectConfig(document);
  const datasetMenuProps = {
    defaultFieldId: document.dataset.schema.primary_field_id,
    fields: document.dataset.schema.fields.map((item) => ({ id: item.id, label: fieldLabel(item, propertyFields, t), propertyKey: item.property_key, type: item.type, options: item.options })),
    config: storedAutoCollectConfig,
    notebookPath,
    notebookId: resolvedNotebookId,
    showLocation: false,
    saving: saving || !editable,
    t,
    onSave: (condition: TableAutoCollectCondition) => saveAutoCollectCondition(document.dataset.schema.fields[0], condition),
    onSavePath: saveAutoCollectPath,
  };

  const columnFilterMenu = (fieldId: string) => (onFilterOpenChange: (open: boolean) => void) => (
    <TableDatasetMenu
      {...datasetMenuProps}
      scopedFieldId={fieldId}
      filterLabel={t('multidimensionalTable.autoCollect.columnFilter')}
      filterOnly
      embedded
      onFilterOpenChange={onFilterOpenChange}
    />
  );

  const closeDatasetSubmenus = () => {
    setDatasetFilterOpen(false);
    setFieldPanelHeaderId(null);
    setDatasetPresetMenuOpen(false);
    setNewFieldTypeMenuOpen(false);
    setNewFieldPresetMenuOpen(false);
    if (newFieldOpen) {
      // Closing the parent menu should discard an unfinished new-field draft.
      skipNewFieldSaveOnCloseRef.current = true;
      setNewFieldOpen(false);
      setNewFieldAnchor(null);
    }
  };
  const openDatasetFieldManager = () => {
    setHeaderMenuFieldId(null);
    setFieldPanelHeaderId(null);
    setDatasetFilterOpen(false);
    setMatchingOpen(true);
  };
  const openColumnInsertEditor = (fieldId: string, side: 'left' | 'right') => {
    const columnHeader = Array.from(tableElementRef.current?.querySelectorAll<HTMLElement>('[data-column-field-id]') ?? [])
      .find((header) => header.dataset.columnFieldId === fieldId);
    if (!columnHeader) return;
    setHeaderMenuFieldId(null);
    openNewFieldEditor(columnHeader, 'table', { fieldId, side });
  };
  const fieldOrder = document.dataset.schema.field_order;
  const datasetAction = <div className="flex shrink-0 items-center gap-2">
    {(isSaving || hasSaveError || showSavedStatus) && <span role="status" aria-label={isSaving ? '保存中' : hasSaveError ? '未保存' : '已保存'} className="inline-flex items-center whitespace-nowrap text-xs text-[var(--muted-foreground)]">
      {isSaving ? <LoaderCircle className="h-3.5 w-3.5 flowix-spin" aria-hidden="true" /> : hasSaveError ? '未保存' : '已保存'}
    </span>}
    <TableDatasetMenu
      {...datasetMenuProps}
      filterLabel={collectionActionsHost ? t('collection.filter.notes') : undefined}
      open={matchingOpen}
      onOpenChange={(open) => {
        setMatchingOpen(open);
        if (!open) closeDatasetSubmenus();
      }}
      filterOpen={datasetFilterOpen}
      onFilterOpenChange={setDatasetFilterOpen}
      ignoreOutside={fieldPanelHeaderId !== null || newFieldOpen || datasetPresetMenuOpen}
      assetFilter={assetFilterMenu ?? (onOpenAssetFilter && <button type="button" onClick={() => {
          setDatasetFilterOpen(false);
          setMatchingOpen(false);
          onOpenAssetFilter();
        }} className="flex h-8 w-full items-center justify-between rounded-lg px-1.5 text-left text-sm hover:bg-[var(--hover-bg)]">
          <span>{t('collection.filter.assets')}</span>
          <ChevronRight className="h-3.5 w-3.5 text-[var(--muted-foreground)]" aria-hidden="true" />
        </button>)}
      children={<div className="w-full min-w-0 max-w-full space-y-0.5 overflow-x-hidden">
        <p className="agent-conversation__codex-settings-title truncate whitespace-nowrap px-2 py-1.5">展示字段</p>
        <TableFieldList ids={fieldOrder} primaryId={document.dataset.schema.primary_field_id} activeId={fieldPanelHeaderId} disabled={!editable || saving}
          label={(id) => {
            const field = document.dataset.schema.fields.find((item) => item.id === id);
            return field ? fieldLabel(field, propertyFields, t) : BUILTIN_TABLE_FIELDS.find((item) => item.id === id)?.label ?? id;
          }} onReorder={saveFieldOrder} renderField={(id) => {
            const field = document.dataset.schema.fields.find((item) => item.id === id);
            if (field) return <div key={field.id} className="flex h-full w-full min-w-0 items-center gap-2 overflow-hidden pl-[3px] pr-1.5">
            <div className="min-w-0 flex-1 overflow-hidden">
              <TableFieldHeader
                field={field}
                label={fieldLabel(field, propertyFields, t)}
                systemPreset={isSystemPresetField(field)}
                compact
                hideTypeIcon
                saving={saving || !editable}
                open={fieldPanelHeaderId === field.id}
                pendingOption={field.id === groupField?.id ? pendingKanbanOption : null}
                focusOptionId={field.id === groupField?.id ? pendingKanbanOption?.id : null}
                onOptionFocusHandled={(optionId) => setPendingKanbanOption((current) => current?.id === optionId ? null : current)}
                typeChoices={FIELD_TYPE_CHOICES}
                customPresets={tablePresets.custom}
                systemPresets={tablePresets.system}
                isPresetAdded={presetAlreadyAdded}
                onRemovePreset={removePreset}
                t={t}
                typeLabel={(type) => fieldTypeLabel(type, t)}
                typeIconKind={fieldTypeIconKind}
                onOpenChange={(open) => setFieldPanelHeaderId(open ? field.id : null)}
                onSaveEdits={queueHeaderFieldEdits}
                onChangeType={changeFieldType}
                onApplyPreset={applyFieldPreset}
                onHide={isSystemPresetField(field) ? () => hideTableField(field.id) : undefined}
                onDelete={isSystemPresetField(field) ? undefined : deleteField}
                onManagePresets={() => { void windows.openPreferences('noteSettings'); }}
              />
            </div>
                {field.type !== 'primary' && datasetFieldVisibilityButton(field.id, fieldLabel(field, propertyFields, t), 'ml-auto')}
          </div>;
            const builtin = BUILTIN_TABLE_FIELDS.find((item) => item.id === id);
            if (!builtin) return null;
            const builtinField: TableField = builtinPresetTableField(builtin.id) ?? {
              id: builtin.id,
              type: builtin.iconKind === 'date' ? 'Date' : builtin.iconKind === 'number' ? 'Number' : 'Text',
              property_key: builtin.propertyKey ?? builtin.id,
            };
            return <div key={builtin.id} className="flex h-full w-full min-w-0 items-center gap-2 pl-[3px] pr-1.5 text-sm">
            <div className="min-w-0 flex-1 overflow-hidden">
              <TableFieldHeader
                field={builtinField}
                label={builtinTableFieldLabel(builtin, t)}
                trailingLabel={builtinPresetTableField(builtin.id) ? '预设' : '只读'}
                compact
                hideTypeIcon
                readOnly
                saving={saving || !editable}
                open={fieldPanelHeaderId === builtin.id}
                typeChoices={FIELD_TYPE_CHOICES}
                customPresets={tablePresets.custom}
                systemPresets={tablePresets.system}
                t={t}
                typeLabel={(type) => fieldTypeLabel(type, t)}
                typeIconKind={fieldTypeIconKind}
                onOpenChange={(open) => setFieldPanelHeaderId(open ? builtin.id : null)}
                onSaveEdits={queueHeaderFieldEdits}
                onChangeType={changeFieldType}
                onApplyPreset={applyFieldPreset}
                onDelete={deleteBuiltinField}
                onManagePresets={() => { void windows.openPreferences('noteSettings'); }}
              />
            </div>
            {datasetFieldVisibilityButton(builtin.id, builtinTableFieldLabel(builtin, t))}
          </div>;
          }} />
        {canCreateFields && <>
          <div role="separator" aria-hidden="true" className="mx-2 h-px bg-[var(--border)]" />
          <TablePresetMenu
            triggerLabel="从预设选择"
            triggerIcon={<MousePointerClick className="h-4 w-4" aria-hidden="true" />}
            triggerPadding="px-1.5"
            customGroupLabel={t('preferences.documentProperties.group.mine')}
            customPresets={tablePresets.custom}
            systemPresets={tablePresets.system}
            disabled={!editable || saving}
            open={datasetPresetMenuOpen}
            onOpenChange={setDatasetPresetMenuOpen}
            t={t}
            onSelect={(preset) => { setDatasetPresetMenuOpen(false); addField(preset); }}
            onRemove={removePreset}
            isAdded={presetAlreadyAdded}
            onManage={() => {
              setDatasetPresetMenuOpen(false);
              setMatchingOpen(false);
              void windows.openPreferences('noteSettings');
            }}
          />
          <button type="button" data-state={newFieldOpen ? 'open' : 'closed'} disabled={!editable || saving} className="flex h-8 w-full items-center gap-1.5 rounded-lg px-1.5 text-left text-sm hover:bg-[var(--hover-bg)] data-[state=open]:bg-[var(--hover-bg)] disabled:opacity-50" onClick={(event) => {
            openNewFieldEditor(event.currentTarget, 'dataset');
          }}><Plus className="h-4 w-4" />新增属性</button>
        </>}
      </div>}
    />
  </div>;
  const addNoteAction = showAddNoteAction ? <button
    type="button"
    aria-label={t('collection.addNote')}
    title={t('collection.addNote')}
    disabled={!editable || saving || !noteField || !resolvedNotebookId}
    onClick={() => { void addNoteAndReveal(); }}
    className={`inline-flex h-7 shrink-0 items-center rounded-lg border border-[var(--info)] bg-[var(--info)] px-2 ${collectionTabFontSizeClassName} font-medium text-[var(--info-foreground)] hover:opacity-90 disabled:opacity-50`}
  >{t('collection.addNote')}</button> : null;
  // Include the zero-width control anchor and the trailing action cell in colSpan.
  const tableColumnCount = tableViewFields.length + visibleBuiltinFields.length + 2;
  const TABLE_LEADING_GUTTER_WIDTH = 48;
  const TABLE_TRAILING_INSET = 48;
  const tableFieldWidths = tableViewFields.map((field) => ({
    fieldId: field.id,
    width: TABLE_FIELD_WIDTHS[field.type],
  }));
  tableFieldWidths.push(...visibleBuiltinFields.map((field) => ({
    fieldId: field.id,
    width: TABLE_FIELD_WIDTHS[field.type],
  })));
  for (const column of tableFieldWidths) {
    const field = [...tableViewFields, ...visibleBuiltinFields].find((item) => item.id === column.fieldId);
    if (field?.type !== 'URL' && autoColumnWidths[column.fieldId] !== undefined) column.width = autoColumnWidths[column.fieldId];
    column.width = columnStyles[column.fieldId]?.style.width ?? column.width;
    if (columnResizePreview?.viewId === activeViewId && columnResizePreview.fieldId === column.fieldId) column.width = columnResizePreview.width;
  }
  const orderedTableWidths = sortFields(tableFieldWidths, (field) => field.fieldId, columnDrag.order);
  const tableMinWidth = tableFieldWidths.reduce((total, { width }) => total + width, TABLE_ACTION_COLUMN_MIN_WIDTH);
  /**
   * 版式与「表格实际需要的横向宽度」上抛给外壳（整页滚动用）：
   * 表格区带 `container-type: inline-size`，不再向父级贡献 max-content 宽度，
   * 外壳自己量不出来，只能由这里算好传上去。
   */
  const activeLayout = activeView?.layout ?? null;
  const trackContentWidth = activeLayout === 'table'
    ? tableMinWidth + TABLE_TRAILING_INSET + (embeddedInEditor ? 0 : TABLE_LEADING_GUTTER_WIDTH)
    : null;
  const recordsFrameClassName = [
    'multidimensional-table__scrollbar--bottom-clearance min-h-0 flex-1',
    embeddedInEditor && activeLayout === 'table' ? 'multidimensional-table__records--editor-embedded-table' : '',
    pageScroll ? `multidimensional-table__records--page-scroll multidimensional-table__records--layout-${activeLayout ?? 'none'}` : '',
  ].filter(Boolean).join(' ');
  const recordsHorizontalScrollbar = activeLayout === 'kanban' || (!pageScroll && activeLayout === 'table');
  const viewMenu = <TableViewMenu
          hideTrigger={!showNavigation}
          editable={editable}
          saving={saving}
          canDeleteViews={canDeleteViews}
          wizard={viewWizard}
          display={{
            titleVisible: showTableTitle,
            onToggleTitleVisibility: toggleTableTitleVisibility,
            bannerVisible,
            onToggleBannerVisibility,
          }}
          hostTabs={[]}
          canAddDomainTab={false}
          domainAdditionsDisabled={saving || !notebookPath || !notebookId}
          viewFieldChoices={viewFieldChoices}
          calendarDateChoices={calendarDateChoices}
          onSelectCalendarDateField={(fieldId) => void selectViewField(fieldId)}
          statusField={statusField}
          fieldLabelOf={(field) => fieldLabel(field, propertyFields, t)}
          onCreateTableView={() => void createDataTableView()}
          onCreateGalleryView={() => void createGalleryView()}
          onChooseKanbanStatusField={() => void chooseKanbanStatusField()}
          onCreateKanbanViewForStatus={() => void createKanbanViewForStatus()}
          onSelectViewField={(field) => void selectViewField(field)}
          onOpenDatasetFieldManager={openDatasetFieldManager}
          views={document.views.items}
          onReorderViews={reorderViews}
          managingViewId={managingViewId}
          managingViewName={managingViewName}
          onManagingViewNameChange={setManagingViewName}
          manageViewRenameInputRef={manageViewRenameInputRef}
          onFinishManageViewRename={(view, name) => void finishManageViewRename(view, name)}
          onCancelManageViewRename={cancelManageViewRename}
          onBeginManageViewRename={beginManageViewRename}
          onRequestDeleteView={requestDeleteView}
        />;
  const navigation = <CollectionTabBar
        pinned={pageScroll}
        sticky={!embeddedInEditor}
        label={t('collection.tabsLabel')}
        dataTitleVisible={showNavTitle && showTableTitle}
        className={`multidimensional-table__view-nav${embeddedInEditor ? ' px-0' : ''}`}
      >
        {showNavTitle ? <><CollectionTitle filePath={currentFilePath} notebookPath={notebookPath ?? null}
          title={tableDisplayName}
          inputLabel="多维表格名称"
          renameLabel="重命名多维表格"
          renameHint="双击重命名"
          showIcon={!embeddedInEditor}
          edit={{ editing: editingTableName, draft: tableNameDraft, setDraft: setTableNameDraft,
            inputRef: tableNameInputRef, captureCaret: captureTableTitleCaret,
            beginEdit: beginEditTableTitle, commit: commitTableTitle,
            cancel: () => { setEditingTableName(false); setTableNameDraft(tableDisplayName); },
            disabled: !editable || saving || !notebookPath, busy: renamingTable }} />
        <span role="separator" aria-orientation="vertical" className="multidimensional-table__view-nav-separator" /></> : null}
        {/* 宿主 tab 与表格视图 tab 同处一条组：文件树在前，图墙/列表在后。 */}
        <CollectionTabStrip>
          {document.views.items.map((view) => (
            <TabStripItem
              key={view.id}
              label={view.name}
              editId={view.id}
              active={view.id === activeView?.id}
              menuActive={tabMenuKey === view.id}
              editable={editable}
              saving={saving}
              disabled={saving}
              edit={tabEdit}
              onMenuOpenChange={(open) => setTabMenuKey(open ? view.id : null)}
              widthRef={tabEditWidthRef}
              onSelect={() => { void selectView(view.id); }}
              onBeginRename={(width) => beginRenameView(view, width)}
              onCommitRename={(name) => void renameView(view, name)}
              onRequestDelete={() => requestDeleteView(view)}
              deleteDisabled={!editable || !canDeleteViews || saving || document.views.items.length <= 1}
            />
          ))}
        </CollectionTabStrip>
        {/* 「···」更多菜单紧跟在 tab 组之后、滚动区之外：tab 再多也固定可见，
            菜单项仍是添加视图 / 管理全部 tab / 显示标题 / 显示头图。 */}
        {viewMenu}
        {/* 剩余空间由这个空块吸收：tab 少时按钮贴着 tab，右端操作区仍靠窗口右侧。 */}
        <div aria-hidden="true" className="min-w-0 flex-1" />
        {/* 内嵌表格的操作区；工作区集合通过 collectionActionsHost 接收操作。 */}
        {!embeddedInEditor && <>{datasetAction}{addNoteAction}</>}{trailingActions ? trailingActions(datasetAction) : embeddedInEditor ? datasetAction : null}
      </CollectionTabBar>;
  return <PropertyValueTypographyContext.Provider value={valueTypography}>
    {noteFilterSlot?.target && createPortal(<TableDatasetMenu {...datasetMenuProps}
      filterOnly embedded filterLabel={t('collection.filter.notes')} />, noteFilterSlot.target)}
    {onActiveLayoutChange ? <CollectionTrackReporter layout={activeLayout} contentWidth={trackContentWidth} onChange={onActiveLayoutChange} /> : null}
    <div className={`multidimensional-table__surface ${pageScroll ? 'flex flex-col' : 'flex h-full min-h-0 flex-col'} bg-transparent`} data-page-scroll={pageScroll ? 'true' : undefined} style={valueTypography} aria-readonly={!editable}>
    <DeletePresetDialog
      preset={pendingDeleteTarget?.preset ?? null}
      tableCount={pendingDeleteTableCount}
      busy={deletingFieldBusy}
      onCancel={() => { if (!deletingFieldBusy) setPendingDeleteTarget(null); }}
      onConfirm={() => { void confirmDeleteField(); }}
    />
    <div className={pageScroll ? 'flex flex-col' : 'flex min-h-0 flex-1 flex-col overflow-hidden'}>
      {showNavigation ? navigation : <>
        {viewWizard.open ? viewMenu : null}
        {collectionActionsHost ? <CollectionActionsPortal host={collectionActionsHost}>{datasetAction}{addNoteAction}</CollectionActionsPortal> : null}
      </>}
      {/* 整页滚动下**按版式**决定这块的滚动角色（见 multidimensional-table.css）：
          表格 / 画廊是流式内容，交给整页滚动（thead 才能吸在 tab 条下沿）；
          日历 / 看板锁在可见区域里自己滚 —— 看板的横向滚动必须留在内部，
          否则整页（连头图、tab 条）会跟着一起横滚。 */}
      {/* 集合外壳里：整块记录区（表格 / 画廊 / 看板 / 日历）挂统一右键菜单。
          独立打开的表格文档没有这条菜单，这里用空 items 让触发器直接放行。 */}
      <CollectionAreaMenu items={collectionAreaMenu ? areaMenuItems : NO_AREA_MENU_ITEMS}>
      <OverlayScrollbar
        scrollerRef={setRecordsScrollerRef}
        horizontalScrollbar={recordsHorizontalScrollbar}
        className={recordsFrameClassName}
        scrollerClassName="min-h-0 flex h-full flex-col"
        onScroll={handleRecordsScroll}
      >
      {activeView?.layout === 'table' && <div ref={tableDropAreaRef} className={`multidimensional-table__table-drop-area relative min-w-0 w-full ${embeddedInEditor ? 'flex-1' : 'shrink-0'} pr-12`}>
        <div className="relative w-full" style={{ minWidth: tableMinWidth }}>
        <TableRowSelectionCount.Provider value={selectedTableRecordIds.size}>
        <table ref={tableElementRef} onPointerDown={(event) => {
          columnDrag.onPointerDown(event);
          rowDrag.onPointerDown(event);
        }} onClickCapture={(event) => {
          columnDrag.onClickCapture(event);
          rowDrag.onClickCapture(event);
        }} aria-rowcount={virtualTable ? virtualRecordIds.length + 1 : undefined} className="multidimensional-table table-fixed border-collapse text-sm" style={{ width: '100%', minWidth: tableMinWidth }}>
          <colgroup>
            {/* Controls overflow into the leading gutter without taking data-column width. */}
            <col style={{ width: 0 }} />
            {orderedTableWidths.map(({ fieldId, width }) => <col key={fieldId} style={{ width }} />)}
            {/* The unsized action column absorbs remaining space; tableMinWidth reserves the action column’s minimum width. */}
            <col />
          </colgroup>
          <thead className="sticky top-0 z-[1] bg-[var(--document-bg)] text-left text-sm text-[var(--muted-foreground)]">
            <tr><th className="multidimensional-table__row-control-cell" aria-label="行操作" />{sortFields([...tableViewFields.map((field) => <th key={field.id} data-column-field-id={field.id} data-column-drag-preview={columnDrag.draggedId === field.id || undefined} aria-sort={tableSortDirection(activeView.sort, field.id) === 'asc' ? 'ascending' : tableSortDirection(activeView.sort, field.id) === 'desc' ? 'descending' : 'none'} className="group/table-column border-r border-[var(--border)] bg-[var(--document-bg)] p-0 text-left font-normal">
              <div data-state={headerMenuFieldId === field.id ? 'open' : 'closed'} className="multidimensional-table__column-header flex min-w-0 items-center transition-colors hover:bg-[var(--muted)] data-[state=open]:bg-[var(--muted)]">
                <div className="multidimensional-table__header-field relative min-w-0 flex-1" data-selection-control={field.type === 'primary' && renderedTableRecords.length > 0 ? 'true' : undefined} data-selection-active={selectedRenderedRecordCount > 0 ? 'true' : undefined}>
                  <TableFieldHeader
                    field={field}
                    label={fieldLabel(field, propertyFields, t)}
                    systemPreset={isSystemPresetField(field)}
                    saving={saving || !editable}
                    open={headerMenuFieldId === field.id}
                    datasetMenu={columnFilterMenu(field.type === 'primary' ? NOTE_FILENAME_FIELD_ID : field.property_key ?? field.id)}
                    typeChoices={FIELD_TYPE_CHOICES}
                    customPresets={tablePresets.custom}
                    systemPresets={tablePresets.system}
                    isPresetAdded={presetAlreadyAdded}
                    onRemovePreset={removePreset}
                    t={t}
                    typeLabel={(type) => fieldTypeLabel(type, t)}
                    typeIconKind={fieldTypeIconKind}
                    onOpenChange={(open) => setHeaderMenuFieldId(open ? field.id : null)}
                    onSaveEdits={queueHeaderFieldEdits}
                    onChangeType={changeFieldType}
                    onApplyPreset={applyFieldPreset}
                    onHide={field.type === 'primary' ? undefined : () => hideTableField(field.id)}
                    onDelete={isSystemPresetField(field) ? undefined : deleteField}
                    onManagePresets={() => { void windows.openPreferences('noteSettings'); }}
                    grouped={tableGroupField === field.id}
                    onGroupChange={field.type !== 'primary' ? () => void setTableGroup(field.id) : undefined}
                    onInsertColumn={canCreateFields ? (side) => openColumnInsertEditor(field.id, side) : undefined}
                    wrap={columnStyles[field.id]?.style.wrap ?? false}
                    onWrapChange={['primary', 'Text', 'URL', 'Tag', 'MultiSelect'].includes(field.type) ? (wrap) => { if (activeViewId) void saveColumnStyle(activeViewId, field.id, { wrap }); } : undefined}
                    scoreDisplay={columnStyles[field.id]?.style.scoreDisplay ?? 'progress'}
                    onScoreDisplayChange={field.type === 'Score' ? (scoreDisplay) => { if (activeViewId) void saveColumnStyle(activeViewId, field.id, { scoreDisplay }); } : undefined}
                    scoreMax={columnStyles[field.id]?.style.scoreMax ?? 100}
                    onScoreMaxChange={field.type === 'Score' ? (scoreMax) => { if (activeViewId) void saveColumnStyle(activeViewId, field.id, { scoreMax }); } : undefined}
                  />
                  {field.type === 'primary' && renderedTableRecords.length > 0 && <div
                    className="multidimensional-table__header-selection-control"
                    onClick={(event) => event.stopPropagation()}
                    onPointerDown={(event) => event.stopPropagation()}
                  >
                    <FlowixCheckbox
                      checked={selectedRenderedRecordCount === renderedTableRecords.length}
                      indeterminate={selectedRenderedRecordCount > 0 && selectedRenderedRecordCount < renderedTableRecords.length}
                      aria-label={`${selectedRenderedRecordCount === renderedTableRecords.length ? '取消全选' : '全选'}${virtualTable ? '当前筛选结果' : '已加载行'}（${renderedTableRecords.length} 条）`}
                      onCheckedChange={toggleAllTableRecords}
                    />
                  </div>}
                </div>
                <TableSortButton label={fieldLabel(field, propertyFields, t)} direction={tableSortDirection(activeView.sort, field.id)} disabled={!editable || saving} onClick={() => void toggleColumnSort(field.id)} />
              </div>
              <TableColumnResize label={fieldLabel(field, propertyFields, t)} width={tableFieldWidths.find((column) => column.fieldId === field.id)!.width} disabled={!editable || saving} onPreview={(width) => setColumnResizePreview(width === null || !activeViewId ? null : { viewId: activeViewId, fieldId: field.id, width })} onCommit={(width) => { if (activeViewId) void commitColumnWidth(activeViewId, field.id, width); }} />
            </th>),
            ...visibleBuiltinFields.map((field) => {
              const builtinSchemaField: TableField = builtinPresetTableField(field.id) ?? {
                id: field.id,
                type: field.type,
                property_key: field.propertyKey ?? field.id,
              };
              return <th key={field.id} data-column-field-id={field.id} data-column-drag-preview={columnDrag.draggedId === field.id || undefined} aria-sort={tableSortDirection(activeView.sort, field.id) === 'asc' ? 'ascending' : tableSortDirection(activeView.sort, field.id) === 'desc' ? 'descending' : 'none'} className="group/table-column border-r border-[var(--border)] bg-[var(--document-bg)] p-0 text-left font-normal">
              <div data-state={headerMenuFieldId === field.id ? 'open' : 'closed'} className="multidimensional-table__column-header flex min-w-0 items-center transition-colors hover:bg-[var(--muted)] data-[state=open]:bg-[var(--muted)]">
                <div className="min-w-0 flex-1">
                  <TableFieldHeader
                    field={builtinSchemaField}
                    label={builtinTableFieldLabel(field, t)}
                    trailingLabel={builtinPresetTableField(field.id) ? '预设' : '只读'}
                    readOnly
                    saving={saving || !editable}
                    open={headerMenuFieldId === field.id}
                    datasetMenu={columnFilterMenu(field.propertyKey ?? field.id)}
                    typeChoices={FIELD_TYPE_CHOICES}
                    customPresets={tablePresets.custom}
                    systemPresets={tablePresets.system}
                    t={t}
                    typeLabel={(type) => fieldTypeLabel(type, t)}
                    typeIconKind={fieldTypeIconKind}
                    onOpenChange={(open) => setHeaderMenuFieldId(open ? field.id : null)}
                    onSaveEdits={queueHeaderFieldEdits}
                    onChangeType={changeFieldType}
                    onApplyPreset={applyFieldPreset}
                    onHide={() => hideTableField(field.id)}
                    onDelete={deleteBuiltinField}
                    onManagePresets={() => { void windows.openPreferences('noteSettings'); }}
                    grouped={tableGroupField === field.id}
                    onGroupChange={() => void setTableGroup(field.id)}
                    onInsertColumn={canCreateFields ? (side) => openColumnInsertEditor(field.id, side) : undefined}
                    wrap={columnStyles[field.id]?.style.wrap ?? false}
                    onWrapChange={['Text', 'URL', 'Tag', 'MultiSelect'].includes(field.type) ? (wrap) => { if (activeViewId) void saveColumnStyle(activeViewId, field.id, { wrap }); } : undefined}
                    scoreDisplay={columnStyles[field.id]?.style.scoreDisplay ?? 'progress'}
                  />
                </div>
                <TableSortButton label={builtinTableFieldLabel(field, t)} direction={tableSortDirection(activeView.sort, field.id)} disabled={!editable || saving} onClick={() => void toggleColumnSort(field.id)} />
              </div>
              <TableColumnResize label={builtinTableFieldLabel(field, t)} width={tableFieldWidths.find((column) => column.fieldId === field.id)!.width} disabled={!editable || saving} onPreview={(width) => setColumnResizePreview(width === null || !activeViewId ? null : { viewId: activeViewId, fieldId: field.id, width })} onCommit={(width) => { if (activeViewId) void commitColumnWidth(activeViewId, field.id, width); }} />
            </th>;
            })], (cell) => String(cell.key), columnDrag.order)}
            <th className="multidimensional-table__column-action-header border-r border-[var(--border)] bg-[var(--document-bg)] px-2 text-left" aria-label="表格操作">
              {canCreateFields && <button
                type="button"
                disabled={saving}
                aria-label="添加属性"
                title="添加属性"
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)] disabled:opacity-40"
                onClick={(event) => {
                  openNewFieldEditor(event.currentTarget, 'table');
                }}
              ><Plus className="h-4 w-4" aria-hidden="true" /></button>}
            </th></tr>
          </thead>
          <tbody ref={tableBodyRef} onPointerDownCapture={(event) => {
            const row = (event.target as Element).closest<HTMLTableRowElement>('tr[data-table-record]');
            if (row?.dataset.tableRecord) retainTableRow(row.dataset.tableRecord);
          }} onFocusCapture={(event) => {
            const row = (event.target as Element).closest<HTMLTableRowElement>('tr[data-table-record]');
            if (row?.dataset.tableRecord) retainTableRow(row.dataset.tableRecord);
          }}>{(virtualTable ? tableWindow.segments : groupedSegments ?? renderedTableRecords.map((record, index) => ({ type: 'row' as const, index, id: record.id }))).map((windowSegment) => {
            if (windowSegment.type === 'spacer') return <tr key={windowSegment.key} aria-hidden="true"><td colSpan={tableColumnCount} style={{ height: windowSegment.size, padding: 0, border: 0 }} /></tr>;
            const virtualIndex = virtualTable && windowSegment.type === 'row' ? windowSegment.index : undefined;
            const segment = virtualTable && groupedSegments && windowSegment.type === 'row' ? groupedSegments[windowSegment.index] : windowSegment;
            if (!segment) return null;
            if (segment.type === 'group') {
              const formatted = tableGroupField && segment.label && segment.sample && [NOTE_CREATED_AT_FIELD_ID, NOTE_UPDATED_AT_FIELD_ID, NOTE_SIZE_FIELD_ID].includes(tableGroupField)
                ? builtinTableFieldValue(tableGroupField, noteForRecord(segment.sample), notebookPath) : segment.label;
              const unloadedRecords = !virtualTable && !tableDropPreview && !collapsedGroups.has(segment.label)
                ? segment.records.filter((record) => !renderedTableRecordIds.has(record.id))
                : [];
              return <tr key={segment.id} ref={virtualTable ? tableWindow.measureElement : undefined} data-index={virtualIndex} aria-rowindex={virtualIndex === undefined ? undefined : virtualIndex + 2}><td colSpan={tableColumnCount} className="border-b border-[var(--border)] bg-[var(--document-bg)] py-1 text-left"><button type="button" aria-expanded={!collapsedGroups.has(segment.label)} onClick={() => setCollapsedGroups((current) => { const next = new Set(current); if (next.has(segment.label)) next.delete(segment.label); else next.add(segment.label); return next; })} className="inline-flex items-center px-[var(--multidimensional-table-content-inset)] py-1 font-semibold"><span className="mr-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center"><svg viewBox="0 0 12 12" aria-hidden="true" className={`relative -left-px h-3 w-3 transition-transform ${collapsedGroups.has(segment.label) ? '' : 'rotate-90'}`}><path d="M4 2.1 8.8 5.1a1.05 1.05 0 0 1 0 1.8L4 9.9a1.05 1.05 0 0 1-1.6-.9V3A1.05 1.05 0 0 1 4 2.1Z" fill="currentColor" /></svg></span>{formatted || '未设置'}</button>
                {unloadedRecords.length > 0 && <button
                  type="button"
                  className="rounded px-2 py-1 text-xs text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
                  onClick={() => {
                    const ids = unloadedRecords.slice(0, tablePageSize).map((record) => record.id);
                    setPinnedTableRecordIds((current) => [...new Set([...current, ...ids])]);
                  }}
                >{t('multidimensionalTable.loadGroupRecords', { count: Math.min(unloadedRecords.length, tablePageSize) })}</button>}
              </td></tr>;
            }
            const record = renderedTableRecords[segment.index];
            if (!record) return null;
            const noteKey = noteKeyForRecord(record);
            const note = noteKey ? noteByKey.get(noteKey) : undefined;
            const noteStatus = !noteKey ? 'draft' : note ? 'linked' : notesLoadError ? 'unknown' : 'missing';
            const isDropPreview = tableDropPreview?.draggedPaths.includes(record.note_path.replace(/\\/g, '/')) ?? false;
            return <TableRecordRow
              key={segment.id}
              virtualIndex={virtualIndex}
              measureRow={virtualTable ? tableWindow.measureElement : undefined}
              record={record}
              isDropPreview={isDropPreview}
              canReorder={editable && !tableGroupField && explicitTableRecordIds.has(record.id)}
              isDragging={rowDrag.draggedId === record.id}
              showBottomBorder
              imagePaths={imagePaths}
              notePropertyEditorValue={notePropertyEditorValue}
              fields={tableViewFields}
              builtinFields={visibleBuiltinFields}
              fieldOrder={columnDrag.order}
              columnStyles={columnStyles}
              titleField={titleField}
              note={note}
              isRuleLinked={conditionRecordIds.has(record.id)}
              notebookPath={notebookPath}
              noteStatus={noteStatus}
              autoOpenPrimaryEditor={autoOpenPrimaryRecordId === record.id && (!groupedSegments || autoOpenGroupRowId === segment.id)}
              imageUrls={imageUrls}
              onRetryImage={retryTableImage}
              saving={saving}
              cellStatuses={cellStatusesByRecord.get(record.id) ?? EMPTY_CELL_STATUSES}
              rowActionOpen={rowActionRecordId === record.id}
              isSelected={selectedTableRecordIds.has(record.id)}
              onToggleSelected={toggleTableRecord}
              onRowContextMenu={handleRowContextMenu}
              onRetryNoteLookup={retryNoteLookup}
              onMissingNote={handleMissingNote}
              onCreateAndLinkRecordNote={createAndLinkRecordNote}
              onAutoOpenHandled={handleAutoOpenHandled}
              pendingRenameTitle={note && pendingTableRenames[record.id]?.oldPath === note.relativePath ? pendingTableRenames[record.id].title : undefined}
              onRenameNote={renameTableNote}
              onOpenNote={openLinkedNote}
              onDeleteNote={requestDeleteLinkedNote}
              onSelectImage={selectImageForCell}
              onUpdateCell={updateCell}
              onCreateFieldOption={createTableFieldOption}
              onDeleteRecord={handleDeleteRecord}
              onDeleteRow={editable ? handleDeleteTableRow : undefined}
              onRowActionOpenChange={handleRowActionOpenChange}
            />;
          })}
          {renderedTableRecords.length === 0 && (
            <tr>
              <td colSpan={tableColumnCount} className="border-b border-[var(--border)] px-4 py-3 text-center text-sm text-[var(--muted-foreground)]">
                添加数据后查看
              </td>
            </tr>
          )}
          </tbody>
        </table>
        </TableRowSelectionCount.Provider>
        <div className="multidimensional-table__column-resize-overlay">
          {orderedTableWidths.map((column, index) => {
            const field = tableViewFields.find((item) => item.id === column.fieldId);
            const builtin = visibleBuiltinFields.find((item) => item.id === column.fieldId);
            const label = field ? fieldLabel(field, propertyFields, t) : builtin ? builtinTableFieldLabel(builtin, t) : '';
            const left = orderedTableWidths.slice(0, index + 1).reduce((sum, item) => sum + item.width, 0);
            return <TableColumnResize key={column.fieldId} overlay label={label} width={column.width} style={{ left }} disabled={!editable || saving}
              onPreview={(width) => setColumnResizePreview(width === null || !activeViewId ? null : { viewId: activeViewId, fieldId: column.fieldId, width })}
              onCommit={(width) => { if (activeViewId) void commitColumnWidth(activeViewId, column.fieldId, width); }} />;
          })}
        </div>
        </div>
      </div>}
      {activeView?.layout === 'table' && <TableNoteDropOverlay active={Boolean(tableDropPreview)} dropAreaRef={recordsScrollerRef} />}
      {rowDrag.dropMarker && typeof window !== 'undefined' && createPortal(<div
        aria-hidden="true"
        className="multidimensional-table__row-drop-marker"
        style={{ top: rowDrag.dropMarker.top, left: rowDrag.dropMarker.left, width: rowDrag.dropMarker.width }}
      />, window.document.body)}
      {activeView?.layout === 'kanban' && groupField?.type === 'Select' && <TableKanbanView
        embeddedInEditor={embeddedInEditor}
        pageScroll={pageScroll}
        pageScrollRoot={collectionScrollRoot}
        groupField={groupField}
        titleField={titleField ?? document.dataset.schema.fields[0]}
        records={secondaryViewRecords}
        groups={kanbanGroups}
        revealRecordId={revealRecordId}
        onRecordRevealed={finishNoteReveal}
        renderValue={displayFieldValue}
        recordStatus={noteStatusForRecord}
        noteIconForRecord={noteIconForRecord}
        onDropRecord={dropKanbanRecord}
        dropNotebookId={resolvedNotebookId}
        canDropExternal={editable && !saving && Boolean(document && noteField && notebookPath && resolvedNotebookId)}
        onExternalNoteDrop={addExternalNotesToKanban}
        onReorderLane={(sourceId, targetId, insertAfter) => { void reorderKanbanLane(sourceId, targetId, insertAfter); }}
        onAddLane={editable ? () => { void addKanbanLane(); } : undefined}
        onAddTask={(groupId) => { void addKanbanTask(groupId); }}
        onOpenRecord={openLinkedRecord}
        onRenameRecord={editable && !saving ? renameKanbanRecord : undefined}
        onDeleteRecord={editable && !saving ? handleDeleteRecord : undefined}
        canAddTask={editable && Boolean(noteField && resolvedNotebookId && notebookPath) && !saving}
        canAddLane={editable && !saving}
      />}
      {activeView?.layout === 'kanban' && groupField?.type !== 'Select' && <IncompatibleViewEmptyState
        title={t('multidimensionalTable.view.incompatibleTitle')}
        titleAction={editable && <button type="button" disabled={saving} onClick={(event) => {
          viewWizard.configureView(activeView.id, 'kanban', event.currentTarget.getBoundingClientRect());
        }} className="inline-flex items-center gap-1 text-sm text-[var(--primary)] hover:underline disabled:opacity-50">
          选择分组<ChevronRight className="size-4" aria-hidden="true" />
        </button>}
        description={groupField
          ? t('multidimensionalTable.view.kanbanFieldTypeMismatch', {
            field: fieldLabel(groupField, propertyFields, t),
            type: groupField.type !== 'primary' ? t(getPropertyTypeDefinition(groupField.type).labelKey) : t('multidimensionalTable.view.missingField'),
          })
          : t('multidimensionalTable.view.kanbanMissingField')}
      />}
      {activeView?.layout === 'calendar' && calendarDateFieldId && (calendarDateMetadata || calendarField?.type === 'Date') && <TableCalendarView
        embeddedInEditor={embeddedInEditor}
        pageScroll={pageScroll}
        cursor={calendarCursor}
        onCursorChange={setCalendarCursor}
        days={calendarDays}
        groups={calendarGroups}
        positionedRecordId={positionedRecord?.id}
        dateFieldId={calendarDateFieldId}
        dateFieldLabel={calendarDateMetadata?.label ?? (calendarField ? fieldLabel(calendarField, propertyFields, t) : '')}
        dateFieldOptions={calendarDateFieldOptions}
        onDateFieldChange={calendarController.canChangeDateField ? updateCalendarDateField : undefined}
        onCustomDateField={calendarController.canChangeDateField ? () => setMatchingOpen(true) : undefined}
        titleField={document.dataset.schema.fields.find((field) => field.id === calendarTitleFieldId) ?? noteField ?? document.dataset.schema.fields[0]}
        renderValue={displayFieldValue}
        noteColorForRecord={calendarNoteColorForRecord}
        noteIconForRecord={noteIconForRecord}
        dateValueForRecord={(record) => calendarDateMetadata
          ? calendarDateTimeForTimestamp(noteForRecord(record)?.[calendarDateMetadata.timestamp])
          : calendarField ? notePropertyEditorValue(noteForRecord(record), calendarField) : null}
        canMoveRecords={calendarController.canEditDateValues && calendarField?.type === 'Date'}
        dateFieldReadOnly={calendarReadOnly}
        dateFieldReadOnlyReason={calendarDateMetadata ? `日历按${calendarDateMetadata.label}展示，为只读状态` : '当前多维表格为只读状态'}
        weekStart={calendarWeekStart}
        onWeekStartChange={calendarController.canChangeDateField ? updateCalendarWeekStart : undefined}
        onMoveRecord={updateRecordField}
        dropNotebookId={resolvedNotebookId}
        onExternalNoteDrop={addExternalNotesToCalendar}
        onOpenRecord={openLinkedRecord}
        onEditRecord={(recordId, anchorRect) => {
          const record = visibleRecords.find((item) => item.id === recordId);
          if (record?.note_path && !noteForRecord(record)) void cleanMissingRecord(record);
          else openCalendarEditPopover(recordId, anchorRect);
        }}
        addingNoteDate={calendarAddOpen ? calendarAddDate?.date : null}
        onDoubleClickDate={(date, anchorRect) => {
          if (!editable) {
            toast.warning(t('errors.ui.tableReadOnly'));
            return;
          }
          if (calendarDateMetadata && date !== isoDate(new Date())) {
            toast.warning(t('errors.ui.calendarDayOnly', { label: calendarDateMetadata.label }));
            return;
          }
          openCalendarNotePopover(date, anchorRect, calendarDateFieldId);
        }}
      />}
      {activeView?.layout === 'calendar' && (!calendarDateFieldId || (!calendarDateMetadata && calendarField?.type !== 'Date')) && <IncompatibleViewEmptyState
        title={t('multidimensionalTable.view.incompatibleTitle')}
        titleAction={editable && <button type="button" disabled={saving} onClick={(event) => {
          viewWizard.configureView(activeView.id, 'calendar', event.currentTarget.getBoundingClientRect());
        }} className="inline-flex items-center gap-1 text-sm text-[var(--primary)] hover:underline disabled:opacity-50">
          选择日期<ChevronRight className="size-4" aria-hidden="true" />
        </button>}
        description={calendarField
          ? t('multidimensionalTable.view.calendarFieldTypeMismatch', {
            field: fieldLabel(calendarField, propertyFields, t),
            type: calendarField.type !== 'primary' ? t(getPropertyTypeDefinition(calendarField.type).labelKey) : t('multidimensionalTable.view.missingField'),
          })
          : t('multidimensionalTable.view.calendarMissingField')}
      />}
      {activeView?.layout === 'gallery' && <TableGalleryView
        pageScroll={pageScroll}
        scrollRoot={pageScroll ? collectionScrollRoot : recordsScroller}
        virtualized={false}
        onVisibleRecordIdsChange={onGalleryWindowChange}
        dropAreaRef={recordsScrollerRef}
        records={visibleGalleryRecords}
        nextRecordId={secondaryViewRecords[visibleGalleryRecords.length]?.id ?? null}
        titleField={titleField ?? document.dataset.schema.fields[0]}
        fields={galleryFields}
        renderValue={displayFieldValue}
        imageUrl={(record, field) => {
          const path = imagePaths(notePropertyEditorValue(noteForRecord(record), field))[0];
          return path ? imageUrls[`${record.id}:${field.id}:${path}`] ?? null : null;
        }}
        imageUnavailable={(record, field) => {
          const path = imagePaths(notePropertyEditorValue(noteForRecord(record), field))[0];
          const status = path && imageStatuses[`${record.id}:${field.id}:${path}`];
          return status === 'failed' || status === 'budget';
        }}
        onRetryImage={(record, field) => {
          const path = imagePaths(notePropertyEditorValue(noteForRecord(record), field))[0];
          if (path) retryTableImage(path);
        }}
        noteThumbnail={(record) => {
          const note = noteForRecord(record);
          const notePath = note && notebookPath ? joinNotebookMemoPath(notebookPath, note.relativePath) : null;
          return resolveNoteThumbnailSrc(note?.thumbnail, notePath);
        }}
        notePreviewSource={(record) => {
          const note = noteForRecord(record);
          const path = note && notebookPath ? joinNotebookMemoPath(notebookPath, note.relativePath) : null;
          return path && notebookPath && note ? { path, notebook: notebookPath, modified: note.updatedAt } : null;
        }}
        onOpenRecord={(record) => {
          const note = noteForRecord(record);
          if (note) openLinkedNote(note);
          else if (record.note_path) void cleanMissingRecord(record);
          else if (notesLoadError) retryNoteLookup();
          else void createAndLinkRecordNote(record.id, '未命名笔记');
        }}
        recordStatus={noteStatusForRecord}
        noteIcon={(record) => noteForRecord(record)?.icon ?? null}
        dropNotebookId={resolvedNotebookId}
        canDropExternal={editable && Boolean(noteField && notebookPath && resolvedNotebookId) && !saving}
        previewExternalNoteDrop={previewExternalGalleryDrop}
        onExternalNoteDrop={addExternalNotesToGallery}
      />}
      </OverlayScrollbar>
      </CollectionAreaMenu>
      {activeView?.layout === 'gallery' && <TableRecordsFooter
        embeddedInEditor={embeddedInEditor}
        showAdd={false} canAdd={false} onAdd={() => {}}
        hasMore={visibleGalleryRecords.length < secondaryViewRecords.length}
        loadMoreCount={nextGalleryPageRecordCount}
        onLoadMore={() => setGalleryPage((page) => page + 1)} count={secondaryViewRecords.length}
      />}
      {activeView?.layout === 'table' && <TableRecordsFooter
        embeddedInEditor={embeddedInEditor}
        manualLoading={!embeddedInEditor ? manualTableLoading : undefined}
        canSwitchLoadingMode={!isSaving && !hasSaveError && !interactionIds.length && !autoOpenPrimaryRecordId && !rowDrag.draggedId}
        onSwitchLoadingMode={() => {
          setSelectedTableRecordIds(new Set());
          setTablePage(0);
          setPinnedTableRecordIds([]);
          setPendingVirtualRecordId(null);
          setManualTableLoading((current) => !current);
        }}
        showAdd={showAssociateNoteButton} canAdd={editable && !saving && Boolean(noteField)}
        onAdd={() => void addDraftRecordAndOpenNoteEditor()}
        hasMore={!virtualTable && hasMoreTableRecords(visibleRecords, visibleTableRecords)}
        loadMoreCount={nextPageRecordCount}
        onLoadMore={() => setTablePage((page) => page + 1)} count={visibleRecords.length}
      />}
      {!embeddedInEditor && <TableUnlinkedNotes notes={unlinkedTableNotes} missing={missingTableRecords} disabled={!editable || saving || !tableSession.canRepairReferences} onLink={(note) => void restoreUnlinkedNote(note)} onRelink={(note, id) => void restoreUnlinkedNote(note, id)} />}
    </div>
    <Popover open={newFieldOpen} onOpenChange={(open) => {
      setNewFieldOpen(open);
      if (!open) {
        setNewFieldAnchor(null);
        setNewFieldTypeMenuOpen(false);
        setNewFieldPresetMenuOpen(false);
        if (skipNewFieldSaveOnCloseRef.current) skipNewFieldSaveOnCloseRef.current = false;
        else addField();
      }
      }} anchorRect={newFieldAnchor?.rect ?? null}>
      <PopoverContent scrollable side={newFieldAnchor?.side ?? 'left'} align={newFieldAnchor?.align ?? 'start'} sideOffset={0} ignorePopoverOutside={newFieldTypeMenuOpen || newFieldPresetMenuOpen} style={{ zIndex: 160 }} className="max-h-[min(70vh,420px)] w-[213px] max-w-[calc(100vw-16px)] rounded-xl p-1.5 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]">
        <TableFieldEditorForm
          name={newFieldPropertyKey}
          onNameChange={setNewFieldPropertyKey}
          namePlaceholder="填写属性名称"
          onNameSubmit={() => { void addField(); }}
          type={newFieldType}
          typeChoices={FIELD_TYPE_CHOICES}
          onTypeChange={(type) => {
            setNewFieldType(type);
            setNewFieldOptions((current) => type === 'Select' || type === 'MultiSelect'
              ? current.length > 0 ? current : [{ id: `opt_${createUuidV7()}`, label: '' }]
              : []);
          }}
          typeMenuOpen={newFieldTypeMenuOpen}
          onTypeMenuOpenChange={(open) => {
            setNewFieldTypeMenuOpen(open);
            if (open) setNewFieldPresetMenuOpen(false);
          }}
          options={newFieldOptions}
          onOptionsChange={setNewFieldOptions}
          scoreDisplay={newFieldScoreDisplay}
          onScoreDisplayChange={setNewFieldScoreDisplay}
          customPresets={tablePresets.custom}
          systemPresets={tablePresets.system}
          showPresetMenu={false}
          presetMenuOpen={newFieldPresetMenuOpen}
          onPresetMenuOpenChange={(open) => {
            setNewFieldPresetMenuOpen(open);
            if (open) setNewFieldTypeMenuOpen(false);
          }}
          isPresetAdded={presetAlreadyAdded}
          onSelectPreset={(preset) => {
            setNewFieldPresetMenuOpen(false);
            skipNewFieldSaveOnCloseRef.current = true;
            setNewFieldPropertyKey('');
            setNewFieldOptions([]);
            setNewFieldOpen(false);
            void addField(preset);
          }}
          onRemovePreset={removePreset}
          onManagePresets={() => {
            setNewFieldPresetMenuOpen(false);
            skipNewFieldSaveOnCloseRef.current = true;
            setNewFieldOpen(false);
            void windows.openPreferences('noteSettings');
          }}
          afterFooter={<div className="mt-1 flex flex-col gap-1">
            <button
              type="button"
              disabled={!editable || saving || !newFieldPropertyKey.trim()}
              onClick={() => { void addField(); }}
              className="flex h-8 w-full items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--muted)] px-2 text-sm text-[var(--foreground)] hover:bg-[var(--hover-bg)] disabled:cursor-not-allowed disabled:opacity-50"
            >保存</button>
            {newFieldAnchor?.source === 'table' && <>
              <div role="separator" aria-hidden="true" className="mx-2 h-px bg-[var(--border)]" />
              <TablePresetMenu
                triggerLabel="从预设选择"
                customGroupLabel={t('preferences.documentProperties.group.mine')}
                customPresets={tablePresets.custom}
                systemPresets={tablePresets.system}
                disabled={!editable || saving}
                open={newFieldPresetMenuOpen}
                onOpenChange={setNewFieldPresetMenuOpen}
                t={t}
                onSelect={(preset) => {
                  setNewFieldPresetMenuOpen(false);
                  skipNewFieldSaveOnCloseRef.current = true;
                  setNewFieldPropertyKey('');
                  setNewFieldOptions([]);
                  setNewFieldOpen(false);
                  void addField(preset);
                }}
                onRemove={removePreset}
                isAdded={presetAlreadyAdded}
                onManage={() => {
                  setNewFieldPresetMenuOpen(false);
                  skipNewFieldSaveOnCloseRef.current = true;
                  setNewFieldOpen(false);
                  void windows.openPreferences('noteSettings');
                }}
              />
            </>}
          </div>}
          disabled={!editable || saving}
          t={t}
          typeLabel={(type) => fieldTypeLabel(type, t)}
          typeIconKind={fieldTypeIconKind}
        />
      </PopoverContent>
    </Popover>
    <Popover open={calendarAddOpen} onOpenChange={(open) => {
      setCalendarAddOpen(open);
      if (!open) {
        calendarPendingCreatedNoteRef.current = null;
        setCalendarEditingRecord(null);
      }
    }} anchorRect={calendarAddAnchorRect}>
      <PopoverContent scrollable={false} side="right" align="start" sideOffset={8} fitViewport ignorePopoverOutside style={{ zIndex: 160 }} className="calendar-note-create-popover flex max-h-[min(424px,100vh)] w-[320px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl px-2 py-2 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]">
        <NoteCreatePicker
          value={calendarAddTitle} onChange={setCalendarAddTitle}
          mode={calendarEditingRecord ? 'edit' : 'create'}
          disabled={saving || !editable || (!calendarEditingRecord && !resolvedNotebookId)}
          onCreate={calendarEditingRecord ? saveCalendarNoteEdit : createCalendarNote} onCancel={closeCalendarNoteDialog}
          showCreateButton={false}
          actionsLayout="column"
          scrollTitleWithActions
          actions={calendarCreateFields.length > 0 ? <div className="calendar-note-create-fields border-t border-[var(--border)]">
            {calendarCreateFields.map((field) => {
              const value = calendarCreatePropertyValues[field.id];
              const inputClass = 'h-8 w-full rounded-md border-0 bg-transparent px-0 text-sm outline-none placeholder:text-[var(--input-placeholder)] focus:border-0 focus:bg-transparent focus:ring-0 disabled:cursor-not-allowed disabled:opacity-50';
              const setValue = (nextValue: unknown) => setCalendarCreatePropertyValues((current) => ({ ...current, [field.id]: nextValue }));
              const options = field.options?.map((option) => ({ value: option.id, label: option.label })) ?? [];
              const control = field.type === 'Boolean'
                ? <TableBooleanInput value={value} disabled={saving} ariaLabel={fieldLabel(field, propertyFields, t)} onChange={setValue} />
                : field.type === 'Select'
                  ? <SelectValueInput value={String(value ?? '')} options={options} disabled={saving} variant="table" onChange={setValue} />
                  : field.type === 'MultiSelect'
                    ? <MultiSelectValueInput value={Array.isArray(value) ? value.map(String).join(', ') : ''} options={options} disabled={saving} variant="table" onChange={(next) => setValue(next.split(',').map((item) => item.trim()).filter(Boolean))} />
                    : field.type === 'Date'
                      ? <DateValueInput value={String(value ?? '')} disabled={saving} variant="table" onChange={setValue} />
                      : field.type === 'Color'
                        ? <ColorValueInput value={Array.isArray(value) ? value.map(String).join(', ') : ''} disabled={saving} variant="table" onChange={(next) => setValue(next ? next.split(',').map((item) => item.trim()).filter(Boolean) : [])} />
                        : field.type === 'Icon'
                          ? <IconValueInput value={String(value ?? '')} disabled={saving} variant="table" onChange={setValue} />
                          : field.type === 'Tag'
                            ? <TableTagValueInput value={Array.isArray(value) ? value.map(String) : []} disabled={saving} isNoteTags={canonicalizePropertyKey(field.property_key ?? '') === 'tags'} onChange={setValue} />
                            : field.type === 'Text'
                              ? <TableTextValueInput value={String(value ?? '')} disabled={saving} onChange={(next) => setValue(next ?? '')} />
                              : field.type === 'Score'
                                ? <TableNumberInput value={value} disabled={saving} placeholder="" min={0} max={100} stepSize={0.01} onChange={setValue} />
                                : field.type === 'Number'
                                  ? <TableNumberInput value={value} disabled={saving} placeholder="" onChange={setValue} />
                                : field.type === 'Image'
                                  ? <NotePropertyImageValue
                                    value={value}
                                    notebook={resolvedNotebookId && notebookPath ? { id: resolvedNotebookId, path: notebookPath } : undefined}
                                    disabled={saving}
                                    onChange={setValue}
                                  />
                                  : <input type="url" value={String(value ?? '')} disabled={saving} onChange={(event) => setValue(event.currentTarget.value)} className={inputClass} />;
              return <div key={field.id} className="flex min-w-0 items-center gap-2 border-b border-[var(--border)] last:border-b-0">
                <div className="w-fit min-w-[24%] max-w-[36%] shrink-0 truncate text-sm" title={fieldLabel(field, propertyFields, t)}>{fieldLabel(field, propertyFields, t)}</div>
                <div className="multidimensional-table__cell-content calendar-note-create-field-input min-w-0 flex-1 px-1.5">{control}</div>
              </div>;
            })}
          </div> : undefined}
          footer={<div className="flex w-full shrink-0 gap-2 pt-2">
            {!calendarEditingRecord && <Button type="button" variant="outline" size="lg" className="!h-8 flex-1 rounded-lg text-sm" disabled={saving} onClick={closeCalendarNoteDialog}>取消</Button>}
            <Button type="button" size="lg" className="!h-8 flex-1 rounded-lg text-sm" disabled={saving || !editable || (!calendarEditingRecord && !resolvedNotebookId) || !calendarAddTitle.trim()} onClick={() => void (calendarEditingRecord ? saveCalendarNoteEdit() : createCalendarNote())}>
              {saving && <LoaderCircle className="mr-1 h-3.5 w-3.5 flowix-spin" aria-hidden="true" />}
              保存
            </Button>
            {calendarEditingRecord && <Button type="button" variant="outline" size="lg" className="!h-8 flex-1 rounded-lg text-sm" disabled={!noteForRecord(calendarEditingRecord)} onClick={() => openLinkedRecord(calendarEditingRecord.id)}>打开</Button>}
          </div>}
        />
      </PopoverContent>
    </Popover>
    <Dialog open={pendingSortedRowReorder !== null} onOpenChange={(open) => {
      if (!open) setPendingSortedRowReorder(null);
    }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('editor.table.reorderRow')}</DialogTitle>
          <DialogDescription>{t('editor.table.clearSortToReorderConfirm')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => setPendingSortedRowReorder(null)}>{t('dialog.cancel')}</Button>
          <Button type="button" onClick={confirmSortedRowReorder}>{t('editor.table.clearSortToReorderAction')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    {/* 内嵌表格的视图删除；工作区集合统一由外壳管理。 */}
    <Dialog open={viewPendingDelete !== null} onOpenChange={(open) => { if (!open) { cancelDeleteView(); } }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('multidimensionalTable.view.delete')}</DialogTitle>
          <DialogDescription>
            {t('multidimensionalTable.view.deleteConfirm', { name: viewPendingDelete?.name ?? '' })}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => { cancelDeleteView(); }}>{t('dialog.cancel')}</Button>
          <Button type="button" variant="destructive" onClick={() => { confirmDeleteView(); }}>{t('dialog.delete')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </div>
  </PropertyValueTypographyContext.Provider>;
}
