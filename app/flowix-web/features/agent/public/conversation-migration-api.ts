/** Compatibility cleanup for conversations embedded by older editor versions. */
export { removeEmbeddedThreadCardsFromMarkdown } from '../migrations/remove-embedded-thread-cards';
export { promoteRemovedThreadCardsToConversations } from '../migrations/promote-removed-thread-cards';
export type {
  RemovedEmbeddedThreadCard,
  RemovedEmbeddedThreadCardsResult,
} from '../migrations/remove-embedded-thread-cards';
