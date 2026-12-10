import { propertyImagePaths } from '@features/document/public/table-property-input-api';
import { canonicalizePropertyKey } from '@features/properties/public/property-key-api';
import type { I18nKey } from '@/lib/i18n';
import { displayTitleFromFilename } from '@/lib/utils';
import type { NoteEntry } from '@platform/tauri/client';

import {
  BUILTIN_TABLE_FIELDS,
  builtinPresetTableField,
  builtinPresetValue,
  builtinTableFieldValue,
  isBuiltinTableFieldId,
} from './builtin-fields';
import type { MultidimensionalTableDocument, TableRecord, TableView } from './model';
import { notePropertyEditorValue } from './table-note-properties';
import { fieldLabel } from './table-view-helpers';
import { visibleFieldIds } from './table-view-config';
import type { AutoColumnContent } from './use-auto-content-column-widths';

type ColumnValue = string[] | { text: string; extraWidth?: number };
type CachedValue = { note: NoteEntry | undefined; path: string; condition: boolean; value: ColumnValue };

/** Per-view cache: unchanged notes keep their extracted values across edits. */
export class AutoColumnValueCache {
  private columns = new Map<string, { signature: string; values: Map<string, CachedValue> }>();

  column<T extends ColumnValue>(fieldId: string, signature: string,
    rows: readonly { record: TableRecord; note: NoteEntry | undefined }[],
    conditionRecordIds: ReadonlySet<string>, extract: (row: { record: TableRecord; note: NoteEntry | undefined }) => T): T[] {
    let column = this.columns.get(fieldId);
    if (!column || column.signature !== signature) {
      column = { signature, values: new Map() };
      this.columns.set(fieldId, column);
    }
    const old = column.values;
    const next = new Map<string, CachedValue>();
    const result = rows.map((row) => {
      const { record, note } = row;
      const condition = conditionRecordIds.has(record.id);
      const cached = old.get(record.id);
      const value = cached && cached.note === note && cached.path === record.note_path && cached.condition === condition
        ? cached.value as T : extract(row);
      next.set(record.id, { note, path: record.note_path, condition, value });
      return value;
    });
    column.values = next;
    return result;
  }

  retainColumns(ids: ReadonlySet<string>) {
    for (const id of this.columns.keys()) if (!ids.has(id)) this.columns.delete(id);
  }
}

/**
 * 自动列宽的「内容采样」：把当前页每行每列的显示文本取出来，交给
 * `useAutoContentColumnWidths` 量宽。这里只做数据整形——不碰 DOM、不读 ref，
 * 所以从视图组件里搬出来后可以单独测，也让那个两千行的视图少一段重复的类型分派。
 */
export function computeAutoSizedColumns({
  document,
  activeView,
  columnSizingRecords,
  noteForRecord,
  notebookPath,
  propertyFields,
  conditionRecordIds,
  t,
  cache,
}: {
  document: MultidimensionalTableDocument | null;
  activeView: TableView | undefined;
  columnSizingRecords: TableRecord[];
  noteForRecord: (record: TableRecord) => NoteEntry | undefined;
  notebookPath: string | null;
  propertyFields: Parameters<typeof fieldLabel>[1];
  conditionRecordIds: ReadonlySet<string>;
  t: (key: I18nKey) => string;
  cache?: AutoColumnValueCache;
}): AutoColumnContent[] {
  if (!document || activeView?.layout !== 'table') return [];
  const visibleIds = visibleFieldIds(activeView);
  const fields = [
    ...document.dataset.schema.fields.filter((field) => visibleIds.includes(field.id)),
    ...BUILTIN_TABLE_FIELDS.filter((field) => visibleIds.includes(field.id)).flatMap((field) => {
      const preset = builtinPresetTableField(field.id);
      return [preset ?? { id: field.id, name: field.label, type: field.type, property_key: field.propertyKey ?? field.id }];
    }),
  ];
  // Resolve each note once, rather than once for every visible column.
  const rows = columnSizingRecords.map((record) => ({ record, note: noteForRecord(record) }));
  cache?.retainColumns(new Set(fields.map((field) => field.id)));
  return fields.flatMap<AutoColumnContent>((field) => {
    // Field metadata and notebook location affect formatting and option labels.
    const signature = JSON.stringify([field, notebookPath]);
    const values = <T extends ColumnValue>(extract: (row: typeof rows[number]) => T): T[] => cache
      ? cache.column(field.id, signature, rows, conditionRecordIds, extract) : rows.map(extract);
    const label = fieldLabel(field, propertyFields, t);
    if (field.type === 'Tag') return [{
      id: field.id,
      label,
      type: 'tags' as const,
      isNoteTags: canonicalizePropertyKey(field.property_key ?? '') === 'tags',
      itemGapWidth: 4.8,
      values: values(({ note }) => {
        const value = builtinPresetTableField(field.id) ? builtinPresetValue(field.id, note) : notePropertyEditorValue(note, field);
        return Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === 'string') : [];
      }),
    }];
    if (field.type === 'primary') return [{
      id: field.id,
      label,
      type: 'primary' as const,
      textValues: values(({ record, note }) => {
        const text = note
          ? displayTitleFromFilename(note.relativePath)
          : !record.note_path ? '笔记不存在' : `未找到笔记 ${displayTitleFromFilename(record.note_path)}`;
        return { text, extraWidth: note ? 24 + (conditionRecordIds.has(record.id) ? 15 : 0) : 0 };
      }),
    }];
    if (field.type === 'Select' || field.type === 'MultiSelect') return [{
      id: field.id,
      label,
      type: 'chips' as const,
      extraWidth: 22,
      itemGapWidth: 4,
      values: values(({ note }) => {
        const value = builtinPresetTableField(field.id)
          ? builtinPresetValue(field.id, note)
          : notePropertyEditorValue(note, field);
        const optionLabel = (item: unknown) => field.options?.find((option) => option.id === item || option.label === item)?.label ?? String(item);
        if (field.type === 'Select') return value == null || value === '' ? [] : [optionLabel(value)];
        const selected = Array.isArray(value)
          ? value
          : typeof value === 'string' ? value.split(',').map((item) => item.trim()).filter(Boolean) : [];
        return selected.map(optionLabel);
      }),
    }];
    return [{
      id: field.id,
      label,
      type: 'text' as const,
      textValues: values(({ note }) => {
        const builtinPreset = builtinPresetTableField(field.id);
        const value = builtinPreset
          ? builtinPresetValue(field.id, note)
          : isBuiltinTableFieldId(field.id)
            ? builtinTableFieldValue(field.id, note, notebookPath)
            : notePropertyEditorValue(note, field);
        if (field.type === 'Boolean') return { text: '', extraWidth: 16 };
        if (field.type === 'Icon') return { text: '', extraWidth: value ? 48 : 20 };
        if (field.type === 'Color') {
          const colors = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : [];
          const count = colors.map(String).filter(Boolean).length;
          return { text: '', extraWidth: count ? count * 15 - 6 : 0 };
        }
        if (field.type === 'Image') {
          const hasImage = propertyImagePaths(value).length > 0;
          return { text: hasImage ? '' : 'Upload', extraWidth: hasImage ? 36 : 0 };
        }
        return {
          text: value == null ? '' : field.type === 'Score' ? Number(value).toFixed(2) : String(value),
          extraWidth: field.type === 'Score'
            ? 82
            : field.type === 'Number'
              ? isBuiltinTableFieldId(field.id) ? 0 : 24
            : field.type === 'Date' && value && !isBuiltinTableFieldId(field.id) ? 20 : 0,
        };
      }),
    }];
  });
}
