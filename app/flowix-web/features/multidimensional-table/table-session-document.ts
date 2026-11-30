import { externalDocuments } from '@platform/tauri/client';
import { collectionWriteContent, type CollectionDomain } from '@features/collection/public/document-write-api';
import { serializeTableDocument, validateTableDocument } from './model';
import type { MultidimensionalTableDocument } from './model';

/** Apply the same path/default normalization to loads, rename replies and events. */
export function normalizeTableSessionDocument(document: MultidimensionalTableDocument): MultidimensionalTableDocument {
  return {
    ...document,
    dataset: { ...document.dataset, records: { ...document.dataset.records,
      include: document.dataset.records.include.map((record) => ({ ...record, note_path: record.note_path.replace(/\\/g, '/') })),
      exclude: document.dataset.records.exclude.map((record) => ({ ...record, note_path: record.note_path.replace(/\\/g, '/') })),
    } },
  };
}


/** Validate and compare against the last accepted file content before writing. */
export function writeTableSessionDocument({ document, source, domain, filePath, notebookPath }: {
  document: MultidimensionalTableDocument;
  source: string;
  domain: CollectionDomain | null;
  filePath: string;
  notebookPath: string | null;
}) {
  validateTableDocument(document);
  const content = collectionWriteContent({ source, domain, document, serialize: serializeTableDocument });
  return externalDocuments.write({ filePath, content, expectedContent: source, scopePath: notebookPath });
}
