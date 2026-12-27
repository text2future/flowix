import { externalDocuments } from '@platform/tauri/client';
import { collectionWriteContent, type CollectionDomain } from '@features/collection/public/document-write-api';
import { serializeCollectionDocumentV2, type CollectionDocumentV2 } from '@features/collection/public/model-api';
import { tableEnvelope, validateTableDocument } from './model';
import { parseTableSourceAsync } from './parse-table-document';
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
export async function writeTableSessionDocument({ document, source, domain, filePath, notebookPath }: {
  document: MultidimensionalTableDocument;
  source: string;
  domain: CollectionDomain | null;
  filePath: string;
  notebookPath: string | null;
}) {
  // Only a standalone table represents the complete file. Hybrid writes merge
  // the other domains from disk and must never publish a partial envelope.
  let envelope: CollectionDocumentV2 | undefined;
  if (domain !== null) validateTableDocument(document);
  const content = collectionWriteContent({
    source, domain, document,
    serialize: (table) => {
      envelope = tableEnvelope(table);
      return serializeCollectionDocumentV2(envelope);
    },
  });
  const result = await externalDocuments.write({ filePath, content, expectedContent: source, scopePath: notebookPath });
  if (result.status !== 'saved') return result;
  if (result.content === content) return { ...result, document, domain, envelope };
  const saved = await parseTableSourceAsync(result.content);
  return { ...result, document: saved.document, domain: saved.domain, envelope: undefined };
}
