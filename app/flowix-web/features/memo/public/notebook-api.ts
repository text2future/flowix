import { useNoteStore, type Notebook } from '../store/note-store';

/** Reactive lookup for a notebook that can own notebook-scoped resources. */
export function useNotebookById(notebookId: string | null): Notebook | undefined {
  return useNoteStore((state) => state.notebooks.find((notebook) => notebook.id === notebookId && !notebook.missing));
}

/**
 * Reactive notebook registry snapshot.
 *
 * Consumers outside `memo` must not reach into `note-store` directly: that store
 * also owns list filters, sort, paging cursors and startup lifecycle, none of
 * which belong to a notebook-scoped feature.
 */
export function useNotebooks(): readonly Notebook[] {
  return useNoteStore((state) => state.notebooks);
}

/** Non-reactive notebook registry snapshot, for callers outside the render phase. */
export function getNotebooksSnapshot(): readonly Notebook[] {
  return useNoteStore.getState().notebooks;
}

/**
 * Look up a notebook by id without the `missing` filter that
 * `useNotebookById` applies — callers that resolve paths or ownership must see
 * the same entity the store holds.
 */
export function getNotebookById(notebookId: string | null | undefined): Notebook | undefined {
  if (!notebookId) return undefined;
  return useNoteStore.getState().notebooks.find((notebook) => notebook.id === notebookId);
}
