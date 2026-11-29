/** The backend cursor always advances past every item in a returned page. */
export interface ScannedPage<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

/**
 * Fetch bounded pages while applying a client-only predicate. The caller owns
 * the query, cancellation generation, and projection; this module owns only
 * cursor progress and the per-request scan budget.
 */
export async function scanNotePages<T>({
  fetchPage,
  isCurrent,
  cursor,
  fillPage,
  targetSize,
  maxPages,
}: {
  fetchPage: (cursor?: string) => Promise<ScannedPage<T>>;
  isCurrent: () => boolean;
  cursor?: string;
  fillPage: boolean;
  targetSize: number;
  maxPages: number;
}): Promise<ScannedPage<T>> {
  const items: T[] = [];
  let nextCursor = cursor;
  let hasMore = false;
  let scannedPages = 0;
  do {
    const page = await fetchPage(nextCursor);
    if (!isCurrent()) return { items: [], nextCursor: null, hasMore: false };
    scannedPages += 1;
    items.push(...page.items);
    const previousCursor = nextCursor;
    nextCursor = page.nextCursor ?? undefined;
    hasMore = page.hasMore && Boolean(nextCursor);
    if (nextCursor && nextCursor === previousCursor) {
      hasMore = false;
      break;
    }
  } while (fillPage && hasMore && items.length < targetSize && scannedPages < maxPages);
  return { items, nextCursor: nextCursor ?? null, hasMore };
}
