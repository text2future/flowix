import { LazyPropertyIcon } from '@features/document/public/property-icon-lazy-api';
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
  return <span className={`flex min-w-0 items-center gap-1 ${className}`}>
    <LazyPropertyIcon value={iconValue} />
    <span className={titleClassName}>{label ?? renderValue(record, titleField)}</span>
  </span>;
}
