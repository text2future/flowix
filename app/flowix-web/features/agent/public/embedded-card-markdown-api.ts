/**
 * Markdown-only half of the legacy embedded-card cleanup.
 *
 * The editor strips these cards while opening a document, so this entrypoint
 * deliberately excludes the promotion that writes to the agent session store.
 */
export { removeEmbeddedThreadCardsFromMarkdown } from '../migrations/remove-embedded-thread-cards';
export type {
  RemovedEmbeddedThreadCard,
  RemovedEmbeddedThreadCardsResult,
} from '../migrations/remove-embedded-thread-cards';
