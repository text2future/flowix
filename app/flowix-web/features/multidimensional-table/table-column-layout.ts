import { sortFields } from './field-order';
import type { TableFieldType } from './model';
import type { TableColumns } from './table-view-config';
import { TABLE_ACTION_COLUMN_MIN_WIDTH, TABLE_FIELD_WIDTHS } from './table-view-helpers';

export function tableColumnLayout<Field extends { id: string; type: TableFieldType }>(
  fields: readonly Field[],
  order: readonly string[],
  styles: TableColumns,
  autoWidths: Readonly<Record<string, number>>,
  preview: { fieldId: string; width: number } | null,
) {
  const widths = fields.map((field) => {
    const measured = field.type === 'URL' ? undefined : autoWidths[field.id];
    const width = preview?.fieldId === field.id
      ? preview.width
      : styles[field.id]?.style.width ?? measured ?? TABLE_FIELD_WIDTHS[field.type];
    return { field, width };
  });
  let right = 0;
  const columns = sortFields(widths, (column) => column.field.id, order).map((column) => {
    right += column.width;
    return { ...column, right };
  });
  const widthById = new Map(widths.map(({ field, width }) => [field.id, width]));
  return { columns, widthById, minWidth: right + TABLE_ACTION_COLUMN_MIN_WIDTH };
}
