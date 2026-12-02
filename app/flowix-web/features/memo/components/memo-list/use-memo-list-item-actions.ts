import { useCallback } from 'react';

import { joinNotebookMemoPath } from '@/lib/path';
import { toast } from '@/lib/toast';
import { describeError } from '@/lib/friendly-error-message';
import type { NoteListItem } from '@/types/note-item';
import { noteListItemRelativePath } from '@/types/note-item';
import { refreshIndexedMemo } from '@features/memo/services/memo-list-refresh-service';
import { noteRepository } from '@features/memo/services/note-repository';
import { useNoteStore } from '@features/memo/store/note-store';
import { useI18n } from '@/lib/i18n';

interface UseMemoListItemActionsOptions {
  scrollListToTop: () => void;
}

/** Owns persistence and refresh behavior for memo card pin actions. */
export function useMemoListItemActions({
  scrollListToTop,
}: UseMemoListItemActionsOptions) {
  const { t } = useI18n();

  const handleFavoriteToggleAction = useCallback((memo: NoteListItem) => {
    void (async () => {
      const queryKey = useNoteStore.getState().memoListQueryKey;
      const path = joinNotebookMemoPath(
        useNoteStore.getState().selectedNotebook?.path ?? '',
        noteListItemRelativePath(memo),
      ) ?? '';
      try {
        const outcome = await (memo.favorited
          ? noteRepository.unfavorite(path)
          : noteRepository.favorite(path));
        if (outcome === 'notSaved') {
          toast.error(t(memo.favorited ? 'document.command.unpinFailed' : 'document.command.pinFailed'));
          return;
        }
        if (outcome === 'missingCleaned') {
          useNoteStore.getState().applyNoteListChange(memo.notebookId, memo.relativePath, null);
          toast.success(t('memo.favorite.missingCleaned'));
          return;
        }
        await refreshIndexedMemo(memo.notebookId, memo.relativePath);
        const state = useNoteStore.getState();
        // Refresh ordering only if the user is still viewing the same query.
        if (state.selectedNotebook?.id === memo.notebookId && state.memoListQueryKey === queryKey) {
          const loaded = await state.loadNotes({ source: 'memo-pin-toggle' });
          if (loaded && useNoteStore.getState().memoListQueryKey === queryKey) scrollListToTop();
        }
      } catch (error) {
        toast.error(describeError(error, t, 'errors.friendly.generic'));
      }
    })();
  }, [scrollListToTop, t]);

  return { handleFavoriteToggleAction };
}
