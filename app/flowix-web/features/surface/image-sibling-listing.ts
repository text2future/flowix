import { isImageFilePath } from '@features/content/public/content-api';
import { pathComparisonKey } from '@/lib/path';
import { files } from '@platform/tauri/client';

type ImageSiblingListing = {
  paths: string[];
  indexByPath: Map<string, number>;
  expiresAt: number;
};

const LISTING_TTL_MS = 5_000;
const MAX_CACHED_DIRECTORIES = 8;
const byName = new Intl.Collator(undefined, { numeric: true });
const recent = new Map<string, ImageSiblingListing>();
const pending = new Map<string, Promise<ImageSiblingListing>>();

export function cachedImageSiblings(directory: string, filePath: string): ImageSiblingListing | undefined {
  const listing = recent.get(pathComparisonKey(directory));
  if (listing && listing.expiresAt > Date.now() && listing.indexByPath.has(pathComparisonKey(filePath))) return listing;
}

export function readImageSiblings(directory: string): Promise<ImageSiblingListing> {
  const key = pathComparisonKey(directory);
  const inFlight = pending.get(key);
  if (inFlight) return inFlight;

  const request = files.getDirChildren(directory).then((items) => {
    const paths = items
      .filter((item) => item.type === 'document' && isImageFilePath(item.fullPath))
      .sort((a, b) => byName.compare(a.name, b.name))
      .map((item) => item.fullPath);
    const listing = {
      paths,
      indexByPath: new Map(paths.map((path, index) => [pathComparisonKey(path), index])),
      expiresAt: Date.now() + LISTING_TTL_MS,
    };
    recent.delete(key);
    recent.set(key, listing);
    if (recent.size > MAX_CACHED_DIRECTORIES) recent.delete(recent.keys().next().value!);
    return listing;
  }).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
