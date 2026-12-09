import { expect, it } from 'vitest';
import { createTableDocument, parseTableDocument, serializeTableDocument } from './model';
import { fieldLabel } from './table-view-helpers';

it('preserves and displays the primary field name after reopening the table', () => {
  const document = createTableDocument();
  const field = document.dataset.schema.fields[0];
  const t = ((key: string) => key) as Parameters<typeof fieldLabel>[2];
  expect(fieldLabel(field, [], t)).toBe('标题');
  field.name = '项目名称';
  const reopened = parseTableDocument(serializeTableDocument(document));
  expect(fieldLabel(reopened.dataset.schema.fields[0], [], t)).toBe('项目名称');
  expect(reopened.dataset.schema.fields[0]).toMatchObject({ type: 'primary', property_key: 'note' });
});
