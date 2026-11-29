import type { AgentTypeKey, RuntimeConfig } from "@/types/agent";
import type { ChatMessage } from "@/types";

export type AgentConversationSource = {
  /** `thread-card` is a persisted legacy value; it is promoted to `dedicated` on migration. */
  kind: "thread-card" | "dedicated";
  documentPath?: string | null;
  relativePath?: string | null;
  notebookId?: string | null;
};

export interface AgentConversationInstance {
  instanceId: string;
  agentType: AgentTypeKey;
  title: string;
  /** Backend-derived evidence that an untitled conversation has started. */
  readonly hasMessages?: boolean;
  threadId: string | null;
  /** Derived native session identity; never persisted with the UI instance. */
  providerSessionId?: string | null;
  runtimeConfig?: RuntimeConfig | null;
  /** Observability only. The backend is the sole writer and runtime authority. */
  readonly frozenCwd?: string | null;
  source: AgentConversationSource;
  createdAt: number;
  updatedAt: number;
}

export interface AgentConversationMessageState {
  messages: ChatMessage[];
  pendingAssistantId: string | null;
  pendingReasoningId: string | null;
  oldestSequence: number | null;
  snapshotSequence?: number | null;
  hasMoreHistory: boolean;
  loadingInitial: boolean;
  loadingMore: boolean;
}

export interface CreateAgentConversationInstanceInput {
  agentType: AgentTypeKey;
  title: string;
  threadId?: string | null;
  runtimeConfig?: RuntimeConfig | null;
  source: AgentConversationSource;
}
