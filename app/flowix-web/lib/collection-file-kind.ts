import { fileNameFromPath } from './path';

const COLLECTION_SUFFIX = /\.(table|lib|workdocs|index)\.ya?ml$/i;
const KIND_BY_SUFFIX: Partial<Record<string, 'table' | 'media_library' | 'work_documents'>> = {
  table: 'table', lib: 'media_library', workdocs: 'work_documents',
};

function matchCollectionSuffix(path: string | null | undefined) {
  return path ? fileNameFromPath(path).match(COLLECTION_SUFFIX) : null;
}

/** Legacy index filenames identify a collection, but its metadata determines the type. */
export function collectionFileKind(path: string | null | undefined) {
  const name = path ? fileNameFromPath(path) : '';
  const suffix = name.match(COLLECTION_SUFFIX);
  if (!suffix) return undefined;
  if (suffix[0].toLowerCase() === '.index.yaml') return 'legacy-index';
  return name.length > suffix[0].length ? KIND_BY_SUFFIX[suffix[1].toLowerCase()] : undefined;
}

export function collectionFileExtension(path: string | null | undefined): string {
  return matchCollectionSuffix(path)?.[0] ?? '';
}

/** A bare index filename historically represented its containing folder. */
export function isFolderCollectionIndexPath(path: string | null | undefined): boolean {
  return Boolean(path && /^\.index\.yaml$/i.test(fileNameFromPath(path)));
}
