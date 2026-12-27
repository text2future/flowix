import { expect, it } from 'vitest';
import { tableColumnLayout } from './table-column-layout';
import { TABLE_ACTION_COLUMN_MIN_WIDTH, TABLE_FIELD_WIDTHS } from './table-view-helpers';

it('uses preview, saved, measured and default widths in that order, with offsets in drag order', () => {
  const fields = [
    { id: 'primary', type: 'primary' },
    { id: 'text', type: 'Text' },
    { id: 'date', type: 'Date' },
    { id: 'url', type: 'URL' },
  ] as const;
  const { columns, minWidth } = tableColumnLayout(fields, ['primary', 'date', 'text'], {
    primary: { style: { width: 166 } },
    date: { style: { width: 150 } },
  }, { primary: 180, text: 130, date: 128, url: 140 }, { fieldId: 'primary', width: 190 });

  expect(columns.map(({ field, width, right }) => [field.id, width, right])).toEqual([
    ['primary', 190, 190], ['date', 150, 340], ['text', 130, 470],
    ['url', TABLE_FIELD_WIDTHS.URL, 470 + TABLE_FIELD_WIDTHS.URL],
  ]);
  expect(minWidth).toBe(470 + TABLE_FIELD_WIDTHS.URL + TABLE_ACTION_COLUMN_MIN_WIDTH);
});
