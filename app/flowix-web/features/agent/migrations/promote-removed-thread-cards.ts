import { normalizeAgentTypeKey } from '@/lib/agent-types';
import { createLogger } from '@/lib/logger';
import { agentClient } from '@features/agent/store/agent-client';
import {
  createConversationInstanceId,
  normalizeBackendInstance,
} from '@features/agent/store/conversation-slice';
import { useAgentSessionStore } from '@features/agent/store/agent-session-store';
import type { AgentConversationInstance } from '@features/agent/store/agent-conversation-types';
import type { RemovedEmbeddedThreadCard } from './remove-embedded-thread-cards';

const logger = createLogger('agent/conversation-migration');
const inFlightPromotions = new Map<string, Promise<void>>();

function toDedicatedSource(
  instance: AgentConversationInstance,
  notebookId: string | null,
): AgentConversationInstance['source'] {
  return {
    kind: 'dedicated',
    notebookId: instance.source.notebookId ?? notebookId,
    documentPath: null,
    relativePath: null,
  };
}

/** Preserve existing conversations as sidebar conversations after their card is removed. */
export async function promoteRemovedThreadCardsToConversations(
  cards: readonly RemovedEmbeddedThreadCard[],
  notebookId: string | null,
): Promise<void> {
  for (const card of cards) {
    const threadId = card.threadId?.trim() || null;
    const identity = threadId
      ? `thread:${threadId}`
      : card.instanceId ? `instance:${card.instanceId}` : null;
    if (!identity) continue;

    let promotion = inFlightPromotions.get(identity);
    if (!promotion) {
      promotion = promoteRemovedThreadCard(card, notebookId);
      inFlightPromotions.set(identity, promotion);
      void promotion.then(
        () => {
          if (inFlightPromotions.get(identity) === promotion) inFlightPromotions.delete(identity);
        },
        () => {
          if (inFlightPromotions.get(identity) === promotion) inFlightPromotions.delete(identity);
        },
      );
    }
    await promotion;
  }
}

async function promoteRemovedThreadCard(
  card: RemovedEmbeddedThreadCard,
  notebookId: string | null,
): Promise<void> {
  const store = useAgentSessionStore.getState();
  try {
    const threadId = card.threadId?.trim() || null;
    let instance = card.instanceId ? store.getInstance(card.instanceId) : null;

    if (!instance && card.instanceId) {
      const backend = await agentClient.getConversationInstance(card.instanceId).catch(() => null);
      if (backend) {
        instance = normalizeBackendInstance(backend);
        store.ensureInstance(instance);
      }
    }

    if (!instance && threadId) {
      instance = store.findByThreadId(threadId);
      if (!instance) {
        const backend = await agentClient.findConversationByThread(threadId).catch(() => null);
        if (backend) {
          instance = normalizeBackendInstance(backend);
          store.ensureInstance(instance);
        }
      }
    }

    if (!instance && threadId) {
      instance = store.upsertInstance(card.instanceId || createConversationInstanceId(), {
        agentType: normalizeAgentTypeKey(card.agentType),
        title: card.title,
        threadId,
        source: {
          kind: 'dedicated',
          notebookId,
          documentPath: null,
          relativePath: null,
        },
      });
    }

    if (!instance) return;
    const source = toDedicatedSource(instance, notebookId);
    const needsPromotion = instance.source.kind !== source.kind
      || instance.source.notebookId !== source.notebookId
      || !!instance.source.documentPath
      || !!instance.source.relativePath;
    if (!needsPromotion) return;

    store.upsertInstance(instance.instanceId, { source });
    await store.persistInstanceAndWait(instance.instanceId);
  } catch (error) {
    logger.error('failed to promote a legacy embedded conversation', {
      instanceId: card.instanceId,
      threadId: card.threadId,
      error,
    });
  }
}
