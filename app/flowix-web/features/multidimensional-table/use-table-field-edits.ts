import { useCallback, useRef, useState } from 'react';

import { friendlyErrorMessage } from '@/lib/friendly-error-message';
import { joinNotebookMemoPath } from '@/lib/path';
import { toast } from '@/lib/toast';
import { canonicalizePropertyKey, isSystemPropertyKey } from '@features/properties/public/property-key-api';
import { compareAndPatchDocumentProperties } from '@features/document/public/path-properties';
import {
  countPresetTableReferences,
  deletePresetEverywhere,
  ensureTableFieldPreset,
  migrateNotePropertyKey,
  updatePresetFromTable,
} from '@features/properties/public/preset-service-api';
import {
  getPropertyField,
  isSystemPropertyField,
  usePropertyPresets,
} from '@features/properties/public/preset-api';
import type { PropertyFieldConfig } from '@/lib/constants';
import {
  resolvePropertyPreset,
  type PropertyPreset,
} from '@features/document/public/property-model-api';
import { useI18n } from '@/lib/i18n';
import {
  createUuidV7,
  type MultidimensionalTableDocument,
  type TableField,
  type TableFieldOption,
  type TableFieldType,
  type TableRecord,
} from './model';
import { notePropertyEditorValue, renameNoteProperty, valueMatchesFieldType } from './table-note-properties';
import { applyFieldMigrations, migratedOptionValue, planFieldMigrations, type FieldValueMigration } from './table-field-migration';
import { bindTableField, presetFromTableField, retireTablePreset, tableFieldFromPreset } from './table-preset-bindings';
import {
  addPresetField,
  addTableField,
  changeFieldType as changeFieldTypeInDocument,
  removeBuiltinField as removeBuiltinTableField,
  removeField,
  removePresetField,
  viewsRequiringField,
} from './table-commands';
import { tableColumns, type TableScoreDisplayStyle } from './table-view-config';
import type { useTableSession } from './use-table-session';
import type { NoteEntry } from '@platform/tauri/client';
import { PROPERTY_TYPES_KEY, readPropertyTypes } from '@features/document/public/property-model-api';
import { collectionFilterUsesField, type DatasetFilter } from '@features/collection/public/rule-filter-api';
import { reviseCollection } from '@features/collection/public/model-api';

type TableSession = ReturnType<typeof useTableSession>;

export interface UseTableFieldEditsInput {
  session: Pick<TableSession,
    | 'document' | 'saving' | 'setSaving' | 'save' | 'loadSequenceRef' | 'isCurrentSession'
    | 'resolvedNotebookId' | 'setNotes' | 'reportSaveFailure' | 'pendingNotePropertiesRef'>;
  notebookPath: string | null;
  propertyFields: ReturnType<typeof usePropertyPresets>['fields'];
  datasetRecords: TableRecord[];
  notesLoadError: string | null;
  noteForRecord: (record: TableRecord) => NoteEntry | undefined;
  activeViewId: string | null;
}

/**
 * Field lifecycle for the dataset: adding (blank / from preset), renaming
 * (with note property migration), type changes, apply-preset, deletion
 * (including the global preset retirement dialog) and the new-field editor
 * popover state. Callback bodies are moved verbatim from
 * `table-document-view.tsx`.
 */
export function useTableFieldEdits(input: UseTableFieldEditsInput) {
  const {
    session, notebookPath, propertyFields, datasetRecords, notesLoadError, noteForRecord, activeViewId,
  } = input;
  const { document, saving, setSaving, save, loadSequenceRef, isCurrentSession, setNotes, reportSaveFailure, pendingNotePropertiesRef } = session;
  const { t } = useI18n();

  const [newFieldOpen, setNewFieldOpen] = useState(false);
  const [newFieldAnchor, setNewFieldAnchor] = useState<{ rect: DOMRect; align: 'start' | 'end'; side: 'left' | 'right'; source: 'dataset' | 'table'; insert?: { fieldId: string; side: 'left' | 'right' } } | null>(null);
  const [newFieldPropertyKey, setNewFieldPropertyKey] = useState('');
  const [newFieldType, setNewFieldType] = useState<TableFieldType>('Text');
  const [newFieldScoreDisplay, setNewFieldScoreDisplay] = useState<TableScoreDisplayStyle>('progress');
  const [newFieldTypeMenuOpen, setNewFieldTypeMenuOpen] = useState(false);
  const [newFieldPresetMenuOpen, setNewFieldPresetMenuOpen] = useState(false);
  const skipNewFieldSaveOnCloseRef = useRef(false);
  const [datasetPresetMenuOpen, setDatasetPresetMenuOpen] = useState(false);
  const [newFieldOptions, setNewFieldOptions] = useState<TableFieldOption[]>([]);
  const [pendingDeleteTarget, setPendingDeleteTarget] = useState<{ field: TableField; preset: PropertyFieldConfig } | null>(null);
  const [pendingDeleteTableCount, setPendingDeleteTableCount] = useState(0);
  const [deletingFieldBusy, setDeletingFieldBusy] = useState(false);

  const addField = useCallback(async (preset?: PropertyPreset) => {
    if (!document || saving) return;
    try {
      const placeNewField = (next: typeof document) => {
        const insert = newFieldAnchor?.insert;
        if (!insert) return next;
        const order = next.dataset.schema.field_order;
        const newId = order[order.length - 1];
        const remaining = order.slice(0, -1);
        const index = remaining.indexOf(insert.fieldId);
        if (index < 0) return next;
        remaining.splice(index + (insert.side === 'right' ? 1 : 0), 0, newId);
        return { ...next, dataset: { ...next.dataset, schema: { ...next.dataset.schema, field_order: remaining } } };
      };
      if (preset) {
        await save(placeNewField(addPresetField(document, preset)));
        setNewFieldAnchor(null);
        return;
      }
      const propertyKey = newFieldPropertyKey.trim();
      if (!propertyKey) return;
      const options = (newFieldType === 'Select' || newFieldType === 'MultiSelect')
        ? newFieldOptions.reduce<TableFieldOption[]>((result, option) => {
          const label = option.label.trim();
          if (label && !result.some((item) => item.label === label)) result.push({ ...option, label });
          return result;
        }, [])
        : [];
      let field: TableField = {
        id: `fld_${createUuidV7()}`,
        type: newFieldType,
        property_key: propertyKey,
        ...(options.length ? { options } : {}),
        ...(newFieldType === 'Image' ? { multiple: true } : {}),
      };
      const existing = propertyFields.find((item) => canonicalizePropertyKey(item.key).toLowerCase() === canonicalizePropertyKey(propertyKey).toLowerCase());
      if (existing) {
        if (existing.type !== field.type) throw new Error('此属性已有不同类型，请使用已有预设');
        field = tableFieldFromPreset(existing);
      } else field = { ...field, preset_pending: true };
      const addedField = placeNewField(addTableField(document, field));
      const styledField = field.type === 'Score' && newFieldScoreDisplay === 'stars' && activeViewId
        ? {
          ...addedField,
          views: { ...addedField.views, items: addedField.views.items.map((view) => {
            if (view.id !== activeViewId || view.layout !== 'table') return view;
            const columns = tableColumns(view);
            return { ...view, config: { ...view.config, columns: {
              ...columns,
              [field.id]: { style: { ...columns[field.id]?.style, scoreDisplay: newFieldScoreDisplay } },
            } } };
          }) },
        }
        : addedField;
      if (!await save(styledField)) return;
      if (!existing) {
        try { await ensureTableFieldPreset(field); }
        catch (error) { console.warn('Preset sync failed after saving table', error); toast.error(t('errors.friendly.presetSync')); }
      }
    } catch (error) {
      toast.error(friendlyErrorMessage(error, t, 'errors.friendly.propertySave'));
      return;
    }
    setNewFieldOpen(false);
    setNewFieldAnchor(null);
    setNewFieldPropertyKey('');
    setNewFieldOptions([]);
  }, [activeViewId, document, newFieldAnchor, newFieldOptions, newFieldPropertyKey, newFieldScoreDisplay, newFieldType, propertyFields, save, saving, t]);

  const removePreset = useCallback((preset: PropertyPreset) => {
    if (!document || saving) return;
    try {
      void save(removePresetField(document, preset));
    } catch (error) {
      toast.error(friendlyErrorMessage(error, t, 'errors.friendly.propertyDelete'));
    }
  }, [document, save, saving, t]);

  const deleteBuiltinField = useCallback(async (field: TableField): Promise<boolean> => {
    if (!document || saving) return false;
    try {
      return await save(removeBuiltinTableField(document, field.id));
    } catch (error) {
      toast.error(friendlyErrorMessage(error, t, 'errors.friendly.propertyDelete'));
      return false;
    }
  }, [document, save, saving, t]);

  const saveHeaderFieldEdits = useCallback(async (field: TableField, nameDraft: string, optionsDraft: TableFieldOption[]): Promise<boolean> => {
    if (!document || saving) return false;
    if (field.type === 'primary') {
      const current = document.dataset.schema.fields.find((item) => item.id === field.id && item.type === 'primary');
      if (!current) return false;
      const name = nameDraft.trim();
      if (!name || name === (current.name?.trim() || '标题')) return true;
      return save({
        ...document,
        collection: reviseCollection(document.collection),
        dataset: { ...document.dataset, schema: { ...document.dataset.schema, fields: document.dataset.schema.fields.map((item) => item.id === field.id ? { ...item, name } : item) } },
      });
    }
    const expectedRevision = field.preset_revision;
    field = document.dataset.schema.fields.find((item) => item.id === field.id) ?? field;
    const name = nameDraft.trim();
    const nextOptions = field.type === 'Select' || field.type === 'MultiSelect'
      ? optionsDraft.map((option) => ({ ...option, label: option.label.trim() })).filter((option) => option.label)
      : undefined;
    if (nextOptions && new Set(nextOptions.map((option) => option.label)).size !== nextOptions.length) {
      toast.error(t('errors.ui.duplicateOption'));
      return false;
    }
    const optionsChanged = nextOptions !== undefined
      && JSON.stringify(field.options ?? []) !== JSON.stringify(nextOptions);
    const propertyKey = field.property_key;
    if (!propertyKey || !document.dataset.schema.fields.some((item) => item.id === field.id)) return false;
    // A user preset's key IS the name typed in the header. System presets keep
    // their fixed key and only resolve a display label.
    const systemPreset = isSystemPropertyField(field.id)
      || isSystemPropertyKey(propertyKey);
    const keyChanged = !systemPreset && Boolean(name) && name !== propertyKey;
    if (!optionsChanged && !keyChanged) return true;
    if (keyChanged) {
      const normalized = canonicalizePropertyKey(name).toLowerCase();
      if (isSystemPropertyKey(propertyKey) || isSystemPropertyKey(name)
        || !name || ['flowix_property_types', 'flowix_plugin'].includes(normalized)) {
        toast.error(t('errors.ui.systemFieldRename'));
        return false;
      }
      if (document.dataset.schema.fields.some((item) => item.id !== field.id && item.property_key
          && canonicalizePropertyKey(item.property_key).toLowerCase() === normalized)
        || propertyFields.some((item) => item.id !== field.id && canonicalizePropertyKey(item.key).toLowerCase() === normalized)) {
        toast.error(t('errors.ui.duplicateFieldName'));
        return false;
      }
    }
    if (optionsChanged && notesLoadError) { toast.error(t('errors.ui.tableNotesLoading')); return false; }

    const nextKey = keyChanged ? canonicalizePropertyKey(name) : propertyKey;
    let nextField: TableField = { ...field, preset_revision: expectedRevision ?? field.preset_revision, preset_pending: true };
    if (keyChanged) {
      nextField = { ...nextField, property_key: nextKey };
      delete nextField.name;
    }
    if (nextOptions !== undefined) {
      nextField = { ...nextField, options: nextOptions };
      if (nextOptions.length === 0) delete nextField.options;
    }

    const nextDocument: MultidimensionalTableDocument = {
      ...document,
      collection: reviseCollection(document.collection),
      dataset: { ...document.dataset, schema: { ...document.dataset.schema, fields: document.dataset.schema.fields.map((item) => item.id === field.id ? nextField : item) } },
    };
    const sequence = loadSequenceRef.current;

    // Renaming a user preset renames its key everywhere: definition, current
    // table and every note that carries the property.
    if (keyChanged) {
      setSaving(true);
      try {
        const savedNow = await save(nextDocument, true, sequence);
        if (!savedNow) {
          reportSaveFailure(sequence);
          toast.error(t('errors.ui.tableNotSaved'));
          return false;
        }
        try { await updatePresetFromTable(nextField, presetFromTableField(nextField)); }
        catch (error) {
          console.warn('Preset sync failed after saving table', error); toast.error(t('errors.friendly.presetSync'));
          return true;
        }
        const transform = optionsChanged && nextOptions
          ? (value: unknown) => migratedOptionValue(field, nextOptions, value) ?? { value, remove: false }
          : undefined;
        let keyResult: { moved: number; failed: number } = { moved: 0, failed: 0 };
        try { keyResult = await migrateNotePropertyKey(propertyKey, nextKey, transform); }
        catch (error) { toast.error(friendlyErrorMessage(error, t, 'errors.friendly.propertySave')); }
        if (keyResult.failed) toast.error(t('errors.ui.renamePartialConflict', { failed: keyResult.failed }));
        if (isCurrentSession(sequence)) {
          setNotes((current) => current.map((note) => renameNoteProperty(note, propertyKey, nextKey, field, optionsChanged ? nextOptions : undefined, propertyFields)));
        }
        return savedNow;
      } finally {
        if (isCurrentSession(sequence)) setSaving(false);
      }
    }

    let migrations: FieldValueMigration[];
    try {
      migrations = planFieldMigrations(
        datasetRecords.flatMap((record) => {
          const note = noteForRecord(record);
          return note ? [note] : [];
        }), field, propertyKey, optionsChanged ? nextOptions : undefined,
      );
    } catch (error) {
      toast.error(friendlyErrorMessage(error, t, 'errors.friendly.propertySave'));
      return false;
    }
    if (migrations.some(({ noteKey }) => {
      const pending = pendingNotePropertiesRef.current.get(noteKey);
      return pending?.has(propertyKey);
    })) {
      toast.error(t('errors.ui.fieldSaving'));
      return false;
    }
    setSaving(true);
    try {
      const result = await applyFieldMigrations(migrations, async (migration) => {
        const path = notebookPath ? joinNotebookMemoPath(notebookPath, migration.noteKey) : null;
        if (!path) return false;
        if (!isCurrentSession(sequence)) return false;
        const before = {
          [propertyKey]: { exists: true, value: migration.previousValue },
        };
        const after = {
          [propertyKey]: { exists: !migration.remove, value: migration.value },
        };
        return compareAndPatchDocumentProperties(path, before, after, {
          [propertyKey]: field.type === 'primary' ? undefined : field.type,
        });
      }, () => save(nextDocument, true, sequence));
      if (result.saved) {
        try { await updatePresetFromTable(nextField, presetFromTableField(nextField)); }
        catch (error) { toast.error(friendlyErrorMessage(error, t, 'errors.friendly.propertySave')); }
      }
      if (result.failed.length) toast.error(t('errors.ui.syncPartialFailed', { failed: result.failed.length }));
      if (!isCurrentSession(sequence)) return result.saved;
      const applied = new Map(result.retained.map((migration) => [migration.noteKey, migration]));
      if (result.saved && applied.size) setNotes((current) => current.map((note) => {
        const update = applied.get(note.relativePath.replace(/\\/g, '/'));
        if (!update) return note;
        const properties = { ...note.properties };
        if (update.remove) delete properties[propertyKey];
        if (!update.remove) properties[propertyKey] = update.value;
        const types = readPropertyTypes(properties[PROPERTY_TYPES_KEY]);
        if (update.remove || resolvePropertyPreset(propertyKey, propertyFields)) delete types[propertyKey];
        else if (field.type !== 'primary') types[propertyKey] = field.type;
        if (Object.keys(types).length) properties[PROPERTY_TYPES_KEY] = types;
        else delete properties[PROPERTY_TYPES_KEY];
        return { ...note, properties };
      }));
      if (!result.saved) {
        reportSaveFailure(sequence);
        toast.error(t('errors.ui.tableNotSaved'));
      }
      return result.saved;
    } finally {
      if (isCurrentSession(sequence)) setSaving(false);
    }
  }, [datasetRecords, document, isCurrentSession, loadSequenceRef, noteForRecord, notebookPath, notesLoadError, pendingNotePropertiesRef, propertyFields, reportSaveFailure, save, saving, setNotes, setSaving, t]);

  const headerEditsQueueRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const latestHeaderSaverRef = useRef(saveHeaderFieldEdits);
  latestHeaderSaverRef.current = saveHeaderFieldEdits;
  const queueHeaderFieldEdits = useCallback((field: TableField, name: string, options: TableFieldOption[]) => {
    const write = headerEditsQueueRef.current.catch(() => false).then(async () => {
      // Let the previous write publish its document and release the saving state.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      return latestHeaderSaverRef.current(field, name, options);
    });
    headerEditsQueueRef.current = write;
    return write;
  }, []);

  const saveFieldDefinition = useCallback(async (nextDocument: MultidimensionalTableDocument, field: TableField): Promise<boolean> => {
    const pendingDocument = { ...nextDocument, dataset: { ...nextDocument.dataset, schema: {
      ...nextDocument.dataset.schema,
      fields: nextDocument.dataset.schema.fields.map((item) => item.id === field.id ? { ...item, preset_revision: field.preset_revision ?? item.preset_revision, preset_pending: true } : item),
    } } };
    if (!await save(pendingDocument)) return false;
    const persistedField = pendingDocument.dataset.schema.fields.find((item) => item.id === field.id)!;
    try { await updatePresetFromTable(persistedField, presetFromTableField(persistedField)); }
    catch (error) { console.warn('Preset sync failed after saving table', error); toast.error(t('errors.friendly.presetSync')); }
    return true;
  }, [save, t]);

  const changeFieldType = useCallback(async (field: TableField, type: TableFieldType, optionsOverride?: TableField['options']): Promise<boolean> => {
    if (!document || saving || field.type === 'primary' || type === 'primary' || field.type === type) return false;
    if (isSystemPropertyField(field.id)
      || isSystemPropertyKey(field.property_key ?? '')) {
      toast.error(t('errors.ui.systemFieldType'));
      return false;
    }
    const options = type === 'Select' || type === 'MultiSelect'
      ? optionsOverride?.length
        ? optionsOverride
        : field.options?.length
          ? field.options
        : ['选项 1', '选项 2', '选项 3'].map((label) => ({ id: `opt_${createUuidV7()}`, label }))
      : undefined;
    const multiple = type === 'Image' ? field.type === 'Image' ? Boolean(field.multiple) : true : undefined;
    const incompatibleRecords = datasetRecords.filter((record) => {
      const note = noteForRecord(record);
      const value = note && field.property_key && Object.prototype.hasOwnProperty.call(note.properties, field.property_key)
        ? note.properties[field.property_key] : null;
      return !valueMatchesFieldType(value, type, options, Boolean(multiple));
    });
    if (incompatibleRecords.length) {
      toast.error(t('errors.ui.typeIncompatible', { count: incompatibleRecords.length }));
      return false;
    }
    const nextDocument = changeFieldTypeInDocument(document, field.id, type, options, multiple);
    return saveFieldDefinition(nextDocument, { ...field, type });
  }, [datasetRecords, document, noteForRecord, saveFieldDefinition, saving]);

  const applyFieldPreset = useCallback(async (field: TableField, preset: PropertyPreset): Promise<boolean> => {
    if (!document || saving || field.type === 'primary') return false;
    if (isSystemPropertyField(field.id)
      || isSystemPropertyKey(field.property_key ?? '')) return false;
    const propertyKey = preset.key.trim();
    const normalizedKey = canonicalizePropertyKey(propertyKey).toLocaleLowerCase();
    if (!propertyKey || normalizedKey === 'flowix_property_types'
      || document.dataset.schema.fields.some((item) => item.id !== field.id && item.property_key
        && canonicalizePropertyKey(item.property_key).toLocaleLowerCase() === normalizedKey)) {
      toast.error(t('errors.ui.fieldKeyReserved'));
      return false;
    }
    const definition = propertyFields.find((item) => item.id === preset.id && item.id !== undefined)
      ?? propertyFields.find((item) => canonicalizePropertyKey(item.key).toLowerCase() === normalizedKey);
    if (!definition) { toast.error(t('errors.ui.presetsLoading')); return false; }
    const nextField = tableFieldFromPreset(definition);
    const options = nextField.options;
    const incompatibleRecords = datasetRecords.filter((record) => {
      const note = noteForRecord(record);
      const value = note && Object.prototype.hasOwnProperty.call(note.properties, propertyKey)
        ? notePropertyEditorValue(note, nextField)
        : null;
      return !valueMatchesFieldType(value, preset.kind, options, false);
    });
    if (incompatibleRecords.length) {
      toast.error(t('errors.ui.presetIncompatible', { count: incompatibleRecords.length }));
      return false;
    }
    const next = bindTableField(document, field.id, definition);
    return save({ ...next, collection: reviseCollection(document.collection) });
  }, [datasetRecords, document, noteForRecord, propertyFields, save, saving]);

  const deleteField = useCallback(async (field: TableField): Promise<boolean> => {
    if (!document || saving || field.type === 'primary' || field.id === document.dataset.schema.primary_field_id) return false;
    if (isSystemPropertyField(field.id)) return false;
    const preset = getPropertyField(field.id);
    if (!preset) {
      const dependentViews = viewsRequiringField(document, field.id);
      if (dependentViews.length || collectionFilterUsesField(document.dataset.filter as unknown as DatasetFilter | null, field.id)) {
        toast.error(t('errors.ui.fieldInUse'));
        return false;
      }
      return save(removeField(document, field.id));
    }
    setPendingDeleteTarget({ field, preset });
    setPendingDeleteTableCount(await countPresetTableReferences(field.id));
    return true;
  }, [document, save, saving]);

  const confirmDeleteField = useCallback(async () => {
    const target = pendingDeleteTarget;
    if (!document || !target) { setPendingDeleteTarget(null); return; }
    setDeletingFieldBusy(true);
    try {
      const savedCurrentTable = await save(retireTablePreset(document, target.preset));
      if (!savedCurrentTable) {
        toast.error(t('errors.ui.tableNotSavedFieldKept'));
        return;
      }
      const result = await deletePresetEverywhere(target.preset);
      if (result.failed) toast.error(t('errors.ui.deletePartialNotes', { failed: result.failed }));
      setPendingDeleteTarget(null);
    } catch (error) {
      toast.error(friendlyErrorMessage(error, t, 'errors.friendly.propertyDelete'));
    } finally {
      setDeletingFieldBusy(false);
    }
  }, [document, pendingDeleteTarget, save, t]);

  const openNewFieldEditor = useCallback((anchor: HTMLElement, source: 'dataset' | 'table', insert?: { fieldId: string; side: 'left' | 'right' }) => {
    setNewFieldType('Text');
    setNewFieldTypeMenuOpen(false);
    setNewFieldPresetMenuOpen(false);
    setDatasetPresetMenuOpen(false);
    setNewFieldPropertyKey('');
    setNewFieldOptions([]);
    setNewFieldScoreDisplay('progress');
    // Column insertion popovers attach to the selected side of their header.
    setNewFieldAnchor({ rect: anchor.getBoundingClientRect(), align: source === 'dataset' ? 'end' : 'start', side: source === 'table' && insert?.side === 'right' ? 'right' : 'left', source, insert });
    setNewFieldOpen(true);
  }, []);

  return {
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
  };
}
