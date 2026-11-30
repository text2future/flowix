import { getPropertyIconOption } from '@features/document/public/property-icon-options-api';
import type { TableField, TableRecord } from './model';

type ValueRenderer = (record: TableRecord, field: TableField) => string;

export function TableRecordTitle({ record, titleField, renderValue, noteIconForRecord, className = '', titleClassName = 'min-w-0 truncate', label }: {
  record: TableRecord;
  titleField: TableField;
  renderValue: ValueRenderer;
  noteIconForRecord?: (record: TableRecord) => string | null | undefined;
  className?: string;
  titleClassName?: string;
  label?: string;
}) {
  const iconValue = noteIconForRecord?.(record);
  const icon = iconValue ? getPropertyIconOption(iconValue) : null;
  return <span className={`flex min-w-0 items-center gap-1 ${className}`}>
    {icon && <img src={icon.src} alt="" aria-hidden="true" draggable={false} className="h-4 w-4 shrink-0 object-contain" />}
    <span className={titleClassName}>{label ?? renderValue(record, titleField)}</span>
  </span>;
}
