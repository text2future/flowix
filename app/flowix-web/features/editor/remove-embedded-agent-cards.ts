import { createLogger } from '@/lib/logger';
import { removeEmbeddedThreadCardsFromMarkdown } from '@features/agent/public/embedded-card-markdown-api';

const logger = createLogger('editor/embedded-agent-card-migration');

/** Strip historical editor cards and preserve their conversations in the sidebar. */
export function removeEmbeddedAgentCards(
  markdown: string,
  notebookId: string | null,
  onChange?: (content: string) => void,
): string {
  const migration = removeEmbeddedThreadCardsFromMarkdown(markdown);
  if (migration.content !== markdown) onChange?.(migration.content);
  if (migration.cards.length > 0) {
    // Legacy-only path: importing the promotion statically would pull the whole
    // agent session store into the editor bundle for every document. Load it
    // the first time a legacy card is actually found.
    void import('@features/agent/public/conversation-migration-api')
      .then(({ promoteRemovedThreadCardsToConversations }) =>
        promoteRemovedThreadCardsToConversations(migration.cards, notebookId))
      .catch((error: unknown) => {
        logger.error('failed to promote removed thread cards', { error });
      });
  }
  return migration.content;
}
