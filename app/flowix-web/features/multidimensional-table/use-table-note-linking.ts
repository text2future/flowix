import { isTableDatabaseNote } from './table-database-filter';
import { useCallback, useRef, useState } from 'react';

import { friendlyErrorMessage } from '@/lib/friendly-error-message';
import { joinNotebookMemoPath } from '@/lib/path';
import { toast } from '@/lib/toast';
import { displayTitleFromFilename } from '@/lib/utils';
import { setDocumentProperties } from '@features/document/public/path-properties';
import { renameMarkdownTitle } from '@features/document/public/file-operations-api';
import { replaceExternalDocumentPath } from '@features/workspace/public/note-navigation-api';
import { ensureFileDisplayIdentity } from '@/lib/file-display-registry';
import { reviseCollection } from '@features/collection/public/model-api';
import { collections, notes as notesClient, type NoteEntry } from '@platform/tauri/client';
import type { NoteDeleteBatchRequest, NoteListItem } from '@/types/note-item';
import { useI18n } from '@/lib/i18n';
import { createUuidV7, parseTableDocument, type MultidimensionalTableDocument, type TableField, type TableRecord } from './model';
import { builtinPresetTableField } from './builtin-fields';
import { selectPropertyImage, propertyImagePaths } from '@features/document/public/table-property-input-api';
import { notePropertyEditorValue } from './table-note-properties';
import type { useTableSession } from './use-table-session';

type TableSession = ReturnType<typeof useTableSession>;
type NoteForRecord = (record: TableRecord) => NoteEntry | undefined;

export interface UseTableNoteLinkingInput {
  session: Pick<TableSession,
    | 'document' | 'saving' | 'setSaving' | 'save' | 'loadSequenceRef' | 'isCurrentSession'
    | 'resolvedNotebookId' | 'setNotes' | 'reportSaveFailure' | 'requestTableSync' | 'requestTableReload' | 'acceptContent'>;
  noteField: TableField | undefined;
  editable: boolean;
  notebookPath: string | null;
  notebookId: string | null;
  visibleRecords: TableRecord[];
  noteForRecord: NoteForRecord;
  setPendingTablePageRecordId: (recordId: string | null) => void;
  setAutoOpenPrimaryRecordId: (recordId: string | null) => void;
  updateCell: (record: TableRecord, note: NoteEntry | undefined, field: TableField, value: unknown) => void;
}

/**
 * Note linking, creating, renaming and record-level actions shared by
 * the table / gallery / kanban views. Pure logic container: state stays in the
 * session component and flows in through `input`; callback bodies are moved
 * verbatim from `table-document-view.tsx`.
 */
export function useTableNoteLinking(input: UseTableNoteLinkingInput) {
  const {
    session,
    editable, notebookPath, notebookId,
    visibleRecords,
    noteForRecord, setPendingTablePageRecordId, setAutoOpenPrimaryRecordId, updateCell,
  } = input;
  const { document, saving, setSaving, save, loadSequenceRef, isCurrentSession, resolvedNotebookId,
    setNotes, reportSaveFailure, requestTableSync, requestTableReload, acceptContent } = session;
  const { noteField } = input;
  const { t } = useI18n();

  const [rowActionRecordId, setRowActionRecordId] = useState<string | null>(null);

  const addDraftRecordAndOpenNoteEditor = useCallback(async () => {
    if (!editable || !document || !noteField || saving) return;
    const sequence = loadSequenceRef.current;
    const record: TableRecord = {
      id: `rec_${createUuidV7()}`,
      updated_at: new Date().toISOString(),
      note_path: '',
    };
    const records = [...document.dataset.records.include, record];
    setSaving(true);
    try {
      const saved = await save({
        ...document,
        collection: reviseCollection(document.collection),
        dataset: { ...document.dataset, records: { ...document.dataset.records, include: records } },
      }, true, sequence);
      if (!saved || !isCurrentSession(sequence)) return;
      setPendingTablePageRecordId(record.id);
      setAutoOpenPrimaryRecordId(record.id);
    } catch (error) {
      reportSaveFailure(sequence);
      toast.error(friendlyErrorMessage(error, t, 'errors.friendly.tableAddRow'));
    } finally {
      if (isCurrentSession(sequence)) setSaving(false);
    }
  }, [document, editable, isCurrentSession, loadSequenceRef, noteField, save, saving, setSaving, reportSaveFailure, setPendingTablePageRecordId, setAutoOpenPrimaryRecordId, t]);

  const applyCalendarDateToNote = useCallback(async (note: NoteEntry, calendarDate: { fieldId: string; date: string } | null): Promise<NoteEntry> => {
    if (!calendarDate) return note;
    if (!editable) throw new Error('当前引用为只读，无法修改笔记属性');
    const field = document?.dataset.schema.fields.find((item) => item.id === calendarDate.fieldId)
      ?? builtinPresetTableField(calendarDate.fieldId) ?? undefined;
    if (field?.type !== 'Date' || !field.property_key) return note;
    const path = notebookPath ? joinNotebookMemoPath(notebookPath, note.relativePath) : null;
    if (!path) throw new Error('无法确定笔记路径，未能设置日期');
    if (!await setDocumentProperties(path, { [field.property_key]: calendarDate.date }, { [field.property_key]: 'Date' })) {
      throw new Error('笔记日期未能保存');
    }
    return { ...note, updatedAt: Date.now(), properties: { ...note.properties, [field.property_key]: calendarDate.date } };
  }, [document, editable, notebookPath]);

  const createNoteInNotebook = useCallback(async (title?: string, draftId?: string) => {
    if (!editable) throw new Error('当前引用为只读，无法新建笔记');
    if (!resolvedNotebookId) throw new Error('无法确定当前笔记本');
    if (!document || !notebookPath) throw new Error('无法确定当前多维表路径');
    const sequence = loadSequenceRef.current;
    const created = await collections.createNote(resolvedNotebookId, document.collection.id, title ?? '未命名笔记', document.collection.revision, draftId);
    let recordId = draftId;
    if (isCurrentSession(sequence) && created.collectionContent) {
      try {
        const latest = parseTableDocument(created.collectionContent);
        recordId = latest.dataset.records.include.find((record) => record.note_path === created.notePath)?.id ?? recordId;
        acceptContent(created.collectionContent);
      } catch { /* The backend committed; refresh after saving instead of retrying creation. */ }
    }
    if (isCurrentSession(sequence)) requestTableReload();
    const entry = created.entry ?? await notesClient.getIndexed(resolvedNotebookId, created.notePath).catch(() => null) ?? {
      relativePath: created.notePath, title: displayTitleFromFilename(created.notePath), preview: '', thumbnail: null,
      tags: [], todos: [], agents: [], createdAt: Date.now(), updatedAt: Date.now(), favorited: false, icon: null, colors: [], properties: {},
    };
    if (isCurrentSession(sequence)) setNotes((current) => [...current.filter((item) => item.relativePath.replace(/\\/g, '/') !== created.notePath), entry]);
    return { entry, recordId };
  }, [acceptContent, document, editable, isCurrentSession, loadSequenceRef, notebookPath, requestTableReload, resolvedNotebookId, setNotes]);

  const createAndLinkRecordNote = useCallback(async (recordId: string, title: string): Promise<boolean> => {
    const noteTitle = title.trim();
    if (!editable || !document || !noteField || !resolvedNotebookId || !noteTitle || saving) return false;
    const sequence = loadSequenceRef.current;
    setSaving(true);
    try {
      const targetRecord = visibleRecords.find((record) => record.id === recordId);
      if (!targetRecord || targetRecord.note_path) return false;
      await createNoteInNotebook(noteTitle, recordId);
      if (isCurrentSession(sequence)) setPendingTablePageRecordId(recordId);
      return isCurrentSession(sequence);
    } catch (error) {
      reportSaveFailure(sequence);
      toast.error(friendlyErrorMessage(error, t, 'errors.friendly.tableCreateLink'));
      return false;
    } finally {
      if (isCurrentSession(sequence)) setSaving(false);
    }
  }, [createNoteInNotebook, document, editable, isCurrentSession, loadSequenceRef, noteField, resolvedNotebookId, saving, visibleRecords, reportSaveFailure, setSaving, setPendingTablePageRecordId, t]);

  const renameLinkedNote = useCallback(async (_recordId: string, note: NoteEntry, title: string): Promise<NoteEntry | null> => {
    if (!editable || !notebookPath || saving) return null;
    const sequence = loadSequenceRef.current;
    const oldPath = joinNotebookMemoPath(notebookPath, note.relativePath);
    if (!oldPath) return null;
    const identity = ensureFileDisplayIdentity(oldPath);
    setSaving(true);
    try {
      const renamed = await renameMarkdownTitle({
        path: oldPath,
        title,
        scopePath: notebookPath,
        notebook: notebookId ? { id: notebookId, path: notebookPath } : null,
        displayId: identity.displayId,
        onPathChanged: (previousPath, nextPath) => replaceExternalDocumentPath(identity.displayId, previousPath, nextPath),
      });
      if (!renamed) {
        reportSaveFailure(sequence);
        return null;
      }
      if (!renamed.changed) return note;
      const parentPath = note.relativePath.replace(/\\/g, '/').split('/').slice(0, -1).join('/');
      const nextRelativePath = `${parentPath ? `${parentPath}/` : ''}${renamed.filename}`;
      const updatedNote = { ...note, relativePath: nextRelativePath, title: displayTitleFromFilename(nextRelativePath) };
      if (isCurrentSession(sequence)) {
        // Reload the collection and note index together after releasing saving.
        // Updating only the note here leaves the old record path temporarily missing.
        requestTableSync(note.relativePath, nextRelativePath);
      }
      return updatedNote;
    } catch (error) {
      reportSaveFailure(sequence);
      toast.error(friendlyErrorMessage(error, t, 'errors.friendly.noteRename'));
      return null;
    } finally {
      if (isCurrentSession(sequence)) setSaving(false);
    }
  }, [editable, isCurrentSession, loadSequenceRef, notebookId, notebookPath, saving, requestTableSync, reportSaveFailure, setSaving, t]);

  const requestDeleteLinkedNote = useCallback((note: NoteEntry) => {
    const targetNotebookId = resolvedNotebookId ?? notebookId;
    if (!targetNotebookId) return;
    const filename = note.relativePath.split(/[\\/]/).filter(Boolean).pop() ?? note.relativePath;
    const target: NoteListItem = {
      kind: 'path-note',
      notebookId: targetNotebookId,
      relativePath: note.relativePath,
      filename,
      title: note.title,
      preview: note.preview,
      thumbnail: note.thumbnail,
      tags: note.tags,
      todos: note.todos,
      agents: note.agents,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
      favorited: note.favorited,
      icon: note.icon,
      colors: note.colors,
      properties: note.properties,
    };
    window.dispatchEvent(new CustomEvent<NoteListItem>('flowix:request-delete-memo', { detail: target }));
  }, [notebookId, resolvedNotebookId]);

  const removeTableRow = useCallback(async (recordId: string): Promise<'removed' | 'busy' | 'failed'> => {
    if (!editable || !document || saving) return 'busy';
    const record = visibleRecords.find((item) => item.id === recordId);
    if (!record) return 'busy';
    const note = noteForRecord(record);
    // A retained directory file would otherwise be rediscovered at the next scan.
    // Missing links are simply removed, so a future file at that path is not hidden.
    const exclude = note && isTableDatabaseNote(document, record.note_path)
      && !document.dataset.records.exclude.some((item) => item.note_path === record.note_path)
      ? [...document.dataset.records.exclude, { note_path: record.note_path }]
      : document.dataset.records.exclude;
    const nextRecords = { ...document.dataset.records,
      include: document.dataset.records.include.filter((item) => item.id !== recordId), exclude };
    const saved = await save({
      ...document,
      collection: reviseCollection(document.collection),
      dataset: { ...document.dataset, records: nextRecords },
    });
    return saved ? 'removed' : 'failed';
  }, [document, editable, noteForRecord, notebookPath, save, saving, visibleRecords]);

  const cleanMissingRecord = useCallback(async (record: TableRecord) => {
    if (!record.note_path || saving) return;
    const path = notebookPath ? joinNotebookMemoPath(notebookPath, record.note_path) : null;
    if (!path) {
      toast.error(t('errors.ui.linkedNoteUnconfirmed'));
      return;
    }
    try {
      const result = await notesClient.pruneMissing(path);
      if (result === 'present') {
        toast.error(t('errors.ui.noteStillExists'));
        return;
      }
      // 只有真的写回成功才说"已移除"：静默跳过/写入失败都不能谎报成功。
      const outcome = await removeTableRow(record.id);
      if (outcome === 'removed') toast.success(t('errors.ui.linkedNoteGone'));
      else if (outcome === 'busy') toast.error(t('errors.ui.tableSaving'));
    } catch (error) {
      toast.error(friendlyErrorMessage(error, t, 'errors.friendly.notesLoad'));
    }
  }, [notebookPath, removeTableRow, saving, t]);

  const deleteLinkedNote = useCallback((recordId: string) => {
    if (!editable || !document || saving) return;
    const record = visibleRecords.find((item) => item.id === recordId);
    const note = record ? noteForRecord(record) : undefined;
    if (note) requestDeleteLinkedNote(note);
    else if (record?.note_path) void cleanMissingRecord(record);
    else if (record) void removeTableRow(record.id);
  }, [cleanMissingRecord, document, editable, noteForRecord, removeTableRow, requestDeleteLinkedNote, saving, visibleRecords]);

  const deleteRecord = deleteLinkedNote;
  const deleteTableRow = deleteLinkedNote;

  const requestDeleteTableRows = useCallback((
    records: readonly TableRecord[],
    getCurrentDocument: () => MultidimensionalTableDocument | null,
  ) => {
    const targetNotebookId = resolvedNotebookId ?? notebookId;
    if (!editable || !document || saving || !targetNotebookId || records.length < 2) return;
    const sequence = loadSequenceRef.current;
    const relativePaths = new Set<string>();
    const draftIds = new Set<string>();
    for (const record of records) {
      const path = record.note_path.replace(/\\/g, '/');
      if (path.trim()) relativePaths.add(path);
      else draftIds.add(record.id);
    }
    const request: NoteDeleteBatchRequest = {
      kind: 'note-delete-batch',
      rowCount: records.length,
      notebookId: targetNotebookId,
      relativePaths: [...relativePaths],
      removeDrafts: draftIds.size ? async () => {
        const current = getCurrentDocument();
        if (!isCurrentSession(sequence) || current?.collection.id !== document.collection.id) return false;
        const { records: currentRecords } = current.dataset;
        const include = currentRecords.include.filter((record) => record.note_path || !draftIds.has(record.id));
        if (include.length === currentRecords.include.length) return true;
        return save({
          ...current,
          collection: reviseCollection(current.collection),
          dataset: { ...current.dataset, records: { ...currentRecords, include } },
        }, false, sequence);
      } : undefined,
    };
    window.dispatchEvent(new CustomEvent<NoteDeleteBatchRequest>('flowix:request-delete-memo', { detail: request }));
  }, [document, editable, isCurrentSession, loadSequenceRef, notebookId, resolvedNotebookId, save, saving]);

  const updateRecordField = useCallback((recordId: string, fieldId: string, value: unknown) => {
    if (!document) return;
    const record = visibleRecords.find((item) => item.id === recordId);
    const field = document.dataset.schema.fields.find((item) => item.id === fieldId) ?? builtinPresetTableField(fieldId) ?? undefined;
    if (record && field) updateCell(record, noteForRecord(record), field, value);
  }, [document, noteForRecord, updateCell, visibleRecords]);

  const selectImageForCell = useCallback(async (record: TableRecord, note: NoteEntry, field: TableField) => {
    if (field.type !== 'Image' || !editable || saving) return;
    if (!notebookPath || !notebookId) {
      toast.error(t('document.properties.imageUploadFailed'));
      return;
    }
    const relativePath = await selectPropertyImage({ id: notebookId, path: notebookPath }, t);
    if (relativePath) {
      const previous = propertyImagePaths(notePropertyEditorValue(note, field));
      updateCell(record, note, field, [...new Set([...previous, relativePath])]);
    }
  }, [editable, notebookId, notebookPath, saving, t, updateCell]);

  const pendingCalendarNotes = useRef<{
    sequence: number;
    byView: Map<string, {
      title: string;
      fieldId: string;
      date: string;
      created: Awaited<ReturnType<typeof createNoteInNotebook>>;
    }>;
  } | null>(null);
  const createBlankNote = useCallback(async (title: string, calendarDate?: { viewId: string; fieldId: string; date: string }) => {
    if (!editable || !document || !noteField || !resolvedNotebookId || saving) return;
    const sequence = loadSequenceRef.current;
    if (pendingCalendarNotes.current?.sequence !== sequence) {
      pendingCalendarNotes.current = { sequence, byView: new Map() };
    }
    const pendingByView = pendingCalendarNotes.current.byView;
    let committedPath: string | undefined;
    setSaving(true);
    try {
      const pending = calendarDate && pendingByView.get(calendarDate.viewId);
      const retry = pending && pending.title === title && pending.fieldId === calendarDate?.fieldId ? pending : undefined;
      const created = retry?.created ?? await createNoteInNotebook(title);
      if (!isCurrentSession(sequence)) return;
      if (!calendarDate) return created;

      committedPath = created.entry.relativePath;
      const assignment = retry ?? { title, fieldId: calendarDate.fieldId, date: calendarDate.date, created };
      pendingByView.set(calendarDate.viewId, assignment);
      const entry = await applyCalendarDateToNote(created.entry, assignment);
      if (!isCurrentSession(sequence)) return;
      pendingByView.delete(calendarDate.viewId);
      const noteKey = entry.relativePath.replace(/\\/g, '/');
      setNotes((current) => [...current.filter((note) => note.relativePath.replace(/\\/g, '/') !== noteKey), entry]);
      return { ...created, entry };
    } catch (error) {
      if (!isCurrentSession(sequence)) return;
      reportSaveFailure(sequence);
      toast.error(committedPath
        ? t('multidimensionalTable.calendar.dateSaveRetry', { path: committedPath })
        : friendlyErrorMessage(error, t, 'errors.friendly.tableCreateLink'));
    } finally {
      if (isCurrentSession(sequence)) setSaving(false);
    }
  }, [applyCalendarDateToNote, createNoteInNotebook, document, editable, isCurrentSession, loadSequenceRef, noteField, reportSaveFailure, resolvedNotebookId, saving, setNotes, setSaving, t]);

  return {
    rowActionRecordId, setRowActionRecordId,
    addDraftRecordAndOpenNoteEditor,
    applyCalendarDateToNote,
    createNoteInNotebook,
    createAndLinkRecordNote,
    renameLinkedNote,
    cleanMissingRecord,
    deleteLinkedNote,
    deleteRecord,
    removeTableRow,
    deleteTableRow,
    updateRecordField,
    selectImageForCell,
    createBlankNote,
    requestDeleteLinkedNote,
    requestDeleteTableRows,
  };
}
