import type { AgentTypeKey } from '@/types/agent';
import { getAgentType } from '@/lib/agent-types';
import { stripSystemBlock } from '@features/agent/message';
import { beginExternalAgentConversationRun } from '@features/agent/services/external-agent-runtime-service';

export interface EnsureAgentConversationThreadInput {
  prompt: string;
  fallbackTitle: string;
  typeKey: AgentTypeKey;
  currentThreadId: string | null;
  runtimeHandleId: string;
  instanceId: string;
  buildTitle: (prompt: string, fallback: string) => string;
}
export interface EnsureAgentConversationThreadResult {
  threadId: string;
  title: string;
  typeKey: AgentTypeKey;
}

export async function ensureAgentConversationThread(
  input: EnsureAgentConversationThreadInput
): Promise<EnsureAgentConversationThreadResult | null> {
  if (input.currentThreadId) {
    return null;
  }

  const fallbackTitle = stripSystemBlock(input.fallbackTitle).replace(/\s+/g, ' ').trim();
  const nextTitle = stripSystemBlock(input.buildTitle(input.prompt, input.fallbackTitle))
    .replace(/\s+/g, ' ')
    .trim() || fallbackTitle;
  const type = getAgentType(input.typeKey);
  return {
    threadId: beginExternalAgentConversationRun(
      input.runtimeHandleId,
      type.id,
      input.currentThreadId,
      input.instanceId,
    ),
    title: nextTitle,
    typeKey: type.id,
  };
}
