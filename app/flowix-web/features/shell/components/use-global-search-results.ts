import { useEffect, useState } from 'react';
import { notes, searchPdfs, type NoteSearchHit, type PdfSearchHit } from '@platform/tauri/client';
import { createLogger } from '@/lib/logger';

const logger = createLogger('global-search');

export function useGlobalSearchResults(notebookId: string | undefined, query: string) {
  const [hits, setHits] = useState<NoteSearchHit[] | null>(null);
  const [pdfHits, setPdfHits] = useState<PdfSearchHit[] | null>(null);
  const term = query.trim();
  useEffect(() => {
    setHits(null);
    setPdfHits(null);
    if (!notebookId || !term) return;
    let active = true;
    const timer = setTimeout(() => {
      // Each source can finish independently. Only show the empty state after both settle.
      void notes.search(notebookId, term, 30).then(
        (items) => { if (active) setHits(items); },
        (error) => { if (active) { logger.error('search failed', { error }); setHits([]); } },
      );
      void searchPdfs(notebookId, term, 20).then(
        (items) => { if (active) setPdfHits(items); },
        () => { if (active) setPdfHits([]); },
      );
    }, 150);
    return () => { active = false; clearTimeout(timer); };
  }, [notebookId, term]);

  return { hits: hits ?? [], pdfHits: pdfHits ?? [], pending: Boolean(notebookId && term) && (!hits || !pdfHits) };
}
