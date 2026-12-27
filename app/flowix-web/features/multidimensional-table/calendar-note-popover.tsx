import { LoaderCircle } from 'lucide-react';
import {
  ColorValueInput,
  DateValueInput,
  IconValueInput,
  MultiSelectValueInput,
  NotePropertyImageValue,
  SelectValueInput,
} from '@features/document/public/table-property-input-api';
import { canonicalizePropertyKey } from '@features/properties/public/property-key-api';
import { Button } from '@shared/ui/button';
import { Popover, PopoverContent } from '@shared/ui/popover';
import type { TableField } from './model';
import { NoteCreatePicker } from './note-create-picker';
import { TableBooleanInput, TableNumberInput } from './table-record-row';
import { TableTagValueInput } from './table-tag-value-input';
import { TableTextValueInput } from './table-text-value-input';

interface CalendarNotePopoverProps {
  open: boolean;
  anchorRect: DOMRect | null;
  title: string;
  editing: boolean;
  disabled: boolean;
  saving: boolean;
  notebook?: { id: string; path: string };
  fields: readonly TableField[];
  values: Readonly<Record<string, unknown>>;
  fieldLabel: (field: TableField) => string;
  onFieldChange: (id: string, value: unknown) => void;
  onTitleChange: (title: string) => void;
  onOpenChange: (open: boolean) => void;
  onSave: () => unknown;
  onCancel: () => void;
  onOpenNote?: () => void;
}

type CalendarNoteFieldProps = {
  field: TableField;
  value: unknown;
  label: string;
  saving: boolean;
  notebook: CalendarNotePopoverProps['notebook'];
  onChange: (value: unknown) => void;
};

function CalendarNoteField({ field, value, label, saving, notebook, onChange }: CalendarNoteFieldProps) {
  const options = field.options?.map((option) => ({ value: option.id, label: option.label })) ?? [];
  const text = String(value ?? '');
  const items = Array.isArray(value) ? value.map(String) : [];
  switch (field.type) {
    case 'Boolean': return <TableBooleanInput value={value} disabled={saving} ariaLabel={label} onChange={onChange} />;
    case 'Select': return <SelectValueInput value={text} options={options} disabled={saving} variant="table" onChange={onChange} />;
    case 'MultiSelect': return <MultiSelectValueInput value={items.join(', ')} options={options} disabled={saving} variant="table" onChange={(next) => onChange(next.split(',').map((item) => item.trim()).filter(Boolean))} />;
    case 'Date': return <DateValueInput value={text} disabled={saving} variant="table" onChange={onChange} />;
    case 'Color': return <ColorValueInput value={items.join(', ')} disabled={saving} variant="table" onChange={(next) => onChange(next ? next.split(',').map((item) => item.trim()).filter(Boolean) : [])} />;
    case 'Icon': return <IconValueInput value={text} disabled={saving} onChange={onChange} />;
    case 'Tag': return <TableTagValueInput value={items} disabled={saving} isNoteTags={canonicalizePropertyKey(field.property_key ?? '') === 'tags'} onChange={onChange} />;
    case 'Text': return <TableTextValueInput value={text} disabled={saving} onChange={(next) => onChange(next ?? '')} />;
    case 'Score': return <TableNumberInput value={value} disabled={saving} placeholder="" min={0} max={100} stepSize={0.01} onChange={onChange} />;
    case 'Number': return <TableNumberInput value={value} disabled={saving} placeholder="" onChange={onChange} />;
    case 'Image': return <NotePropertyImageValue value={value} notebook={notebook} disabled={saving} onChange={onChange} />;
    default: return <input type="url" value={text} disabled={saving} onChange={(event) => onChange(event.currentTarget.value)}
      className="h-8 w-full rounded-md border-0 bg-transparent px-0 text-sm outline-none placeholder:text-[var(--input-placeholder)] focus:border-0 focus:bg-transparent focus:ring-0 disabled:cursor-not-allowed disabled:opacity-50" />;
  }
}

export function CalendarNotePopover({
  open, anchorRect, title, editing, disabled, saving, notebook, fields, values, fieldLabel,
  onFieldChange, onTitleChange, onOpenChange, onSave, onCancel, onOpenNote,
}: CalendarNotePopoverProps) {
  return <Popover open={open} onOpenChange={onOpenChange} anchorRect={anchorRect}>
    <PopoverContent scrollable={false} side="right" align="start" sideOffset={8} fitViewport ignorePopoverOutside style={{ zIndex: 160 }} className="calendar-note-create-popover flex max-h-[min(424px,100vh)] w-[320px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl px-2 py-2 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]">
      <NoteCreatePicker
        value={title} onChange={onTitleChange}
        mode={editing ? 'edit' : 'create'}
        disabled={saving || disabled}
        onCreate={onSave} onCancel={onCancel}
        showCreateButton={false}
        actionsLayout="column"
        scrollTitleWithActions
        actions={fields.length > 0 ? <div className="calendar-note-create-fields border-t border-[var(--border)]">
          {fields.map((field) => {
            const label = fieldLabel(field);
            return <div key={field.id} className="flex min-w-0 items-center gap-2 border-b border-[var(--border)] last:border-b-0">
              <div className="w-fit min-w-[24%] max-w-[36%] shrink-0 truncate text-sm" title={label}>{label}</div>
              <div className="multidimensional-table__cell-content calendar-note-create-field-input min-w-0 flex-1 px-1.5">
                <CalendarNoteField field={field} value={values[field.id]} label={label} saving={saving} notebook={notebook}
                  onChange={(value) => onFieldChange(field.id, value)} />
              </div>
            </div>;
          })}
        </div> : undefined}
        footer={<div className="flex w-full shrink-0 gap-2 pt-2">
          {!editing && <Button type="button" variant="outline" size="lg" className="!h-8 flex-1 rounded-lg text-sm" disabled={saving} onClick={onCancel}>取消</Button>}
          <Button type="button" size="lg" className="!h-8 flex-1 rounded-lg text-sm" disabled={saving || disabled || !title.trim()} onClick={() => void onSave()}>
            {saving && <LoaderCircle className="mr-1 h-3.5 w-3.5 flowix-spin" aria-hidden="true" />}
            保存
          </Button>
          {editing && <Button type="button" variant="outline" size="lg" className="!h-8 flex-1 rounded-lg text-sm" disabled={!onOpenNote} onClick={onOpenNote}>打开</Button>}
        </div>}
      />
    </PopoverContent>
  </Popover>;
}
