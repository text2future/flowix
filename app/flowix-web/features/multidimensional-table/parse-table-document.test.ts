import { describe, expect, it } from 'vitest';
import { createTableDocument, serializeTableDocument } from './model';
import { parseTableDocumentAsync, parseTableSourceAsync } from './parse-table-document';
import hybridSource from '../../../fixtures/collections/hybrid-folder.yaml?raw';

describe('parseTableDocumentAsync', () => {
  it('parses current table documents through the asynchronous API', async () => {
    const source = serializeTableDocument(createTableDocument());
    const parsed = await parseTableDocumentAsync(source);
    expect(parsed).toMatchObject({ dataset: { records: { include: [], exclude: [] } } });
    expect(parsed.dataset.schema).not.toHaveProperty('name');
  });

  it('preserves hybrid source metadata for writes to the notes domain', async () => {
    expect(await parseTableSourceAsync(hybridSource)).toMatchObject({
      legacy: false,
      domain: 'notes',
      document: { collection: { type: 'table' } },
    });
  });

  it('marks a legacy table for migration while returning its normalized document', async () => {
    const { collection, dataset, views } = createTableDocument();
    const source = JSON.stringify({
      format: 'flowix.collection',
      schema_version: 1,
      collection,
      payload: {
        schema_version: 1,
        table: {
          primary_field_id: dataset.schema.primary_field_id,
          fields: dataset.schema.fields,
          views: views.items.map(({ id, name, layout, config }) => ({ id, name, type: layout, config })),
        },
        records: { data: [] },
      },
    });
    expect(await parseTableSourceAsync(source)).toMatchObject({
      legacy: true,
      domain: null,
      document: { collection: { id: collection.id }, views: { default_id: views.default_id } },
    });
  });
});
