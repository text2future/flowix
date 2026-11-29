import type { AgentTypeKey, RuntimeConfig, RuntimeConfigPatch } from "@/types/agent";
import { DEFAULT_AGENT_TYPE_KEY } from "@/lib/agent-types";
import { stripSystemBlock } from "@features/agent/message";
import { agentClient } from "@features/agent/store/agent-client";
import type {
  AgentConversationInstance,
  AgentConversationSource,
  CreateAgentConversationInstanceInput,
} from "@features/agent/store/agent-conversation-types";
import type { ProjectionSlice } from "@features/agent/store/projection-slice";
import {
  EMPTY_AGENT_CONVERSATION_REGISTRY,
  type AgentConversationRegistry,
} from "@features/agent/store/session-state";
import type { AgentConversationInstance as BackendAgentConversationInstance } from "@platform/tauri/client";
import { normalizeConversationWorkspaceState } from "@features/agent/runtime/conversation-workspace";
import { normalizeWorkspacePath } from "@features/agent/runtime/workspace-path";
import { createFreshExternalAgentThreadId } from "@features/agent/services/external-agent-runtime-adapters";

import { createLogger } from '@/lib/logger';
const logger = createLogger('agent-session');
type SessionSet = (
  updater: (state: ConversationContext) => Partial<ConversationContext> | ConversationContext,
) => void;
type ConversationContext = ConversationSlice &
  Pick<ProjectionSlice, "removeThreadProjection" | "applySessionResolved">;
type SessionGet = () => ConversationContext;
let instanceSequence = 0;
const instancePersistenceQueues = new Map<string, Promise<void>>();
const deletedInstanceIds = new Set<string>();

function markInstanceDeleted(instanceId: string): void {
  deletedInstanceIds.add(instanceId);
  while (deletedInstanceIds.size > 1_000) {
    const oldest = deletedInstanceIds.values().next().value as string | undefined;
    if (!oldest) break;
    deletedInstanceIds.delete(oldest);
  }
}

export function createConversationInstanceId(): string {
  const randomUuid = globalThis.crypto?.randomUUID?.();
  if (randomUuid) return `agent-inst-${randomUuid}`;
  instanceSequence += 1;
  return `agent-inst-${Date.now()}-${instanceSequence}-${Math.random().toString(36).slice(2)}`;
}

function nextUpdatedAt(existing?: AgentConversationInstance): number {
  return Math.max(Date.now(), (existing?.updatedAt ?? 0) + 1);
}

function enqueueInstancePersistence(
  instanceId: string,
  operation: () => Promise<unknown>,
  errorLabel: string,
): void {
  const previous = instancePersistenceQueues.get(instanceId);
  const run = () =>
    operation()
      .then(() => undefined)
      .catch((error) => {
        logger.error(`${errorLabel}:`, error);
      });
  const pending = previous ? previous.then(run, run) : run();
  instancePersistenceQueues.set(instanceId, pending);
  void pending.finally(() => {
    if (instancePersistenceQueues.get(instanceId) === pending) {
      instancePersistenceQueues.delete(instanceId);
    }
  });
}

function queueInstancePersistence<T>(
  instanceId: string,
  operation: () => Promise<T>,
): Promise<T> {
  const previous = instancePersistenceQueues.get(instanceId) ?? Promise.resolve();
  const pending = previous.catch(() => undefined).then(operation);
  const settled = pending.then(
    () => undefined,
    () => undefined,
  );
  instancePersistenceQueues.set(instanceId, settled);
  void settled.finally(() => {
    if (instancePersistenceQueues.get(instanceId) === settled) {
      instancePersistenceQueues.delete(instanceId);
    }
  });
  return pending;
}

function normalizeTitle(title: string | null | undefined): string {
  return stripSystemBlock(title ?? "").replace(/\s+/g, " ").trim();
}

export function persistConversationInstance(instance: AgentConversationInstance): void {
  const { title, providerSessionId: _providerSessionId, ...persisted } = instance;
  enqueueInstancePersistence(
    instance.instanceId,
    () => agentClient.upsertConversationInstance({
      ...persisted,
      initialTitle: title,
      runtimeConfig:
        instance.runtimeConfig && Object.keys(instance.runtimeConfig).length > 0
          ? JSON.stringify(instance.runtimeConfig)
          : null,
    }),
    "Failed to persist instance",
  );
}

async function persistConversationInstanceAndWait(
  instance: AgentConversationInstance,
): Promise<AgentConversationInstance> {
  const { title, providerSessionId: _providerSessionId, ...persisted } = instance;
  const backend = await queueInstancePersistence(instance.instanceId, () =>
    agentClient.upsertConversationInstance({
      ...persisted,
      initialTitle: title,
      runtimeConfig:
        instance.runtimeConfig && Object.keys(instance.runtimeConfig).length > 0
          ? JSON.stringify(instance.runtimeConfig)
          : null,
    }),
  );
  return normalizeBackendInstance(backend);
}

function deletePersistedInstance(instanceId: string): void {
  enqueueInstancePersistence(
    instanceId,
    () => agentClient.deleteConversationInstance(instanceId),
    "Failed to delete instance",
  );
}

function deletePersistedInstancesForThread(threadId: string): Promise<void> {
  return agentClient.deleteConversationInstancesForThread(threadId).then(
    () => undefined,
    (error) => {
      logger.error("Failed to delete thread instances:", error);
      // Lifecycle cleanup must still complete if the best-effort persistence
      // request fails; the next list refresh will reconcile with the backend.
      return undefined;
    },
  );
}

export function normalizeBackendInstance(
  instance: AgentConversationInstance | BackendAgentConversationInstance,
): AgentConversationInstance {
  const providerSessionId = "sessionId" in instance
    ? instance.sessionId ?? null
    : "providerSessionId" in instance ? instance.providerSessionId ?? null : null;
  const { sessionId: _nativeSessionId, ...normalizedInstance } = instance as
    AgentConversationInstance & { sessionId?: string | null };
  const threadTitle = "threadTitle" in instance ? instance.threadTitle : null;
  let runtimeConfig: RuntimeConfig | null = null;
  if (instance.runtimeConfig) {
    if (typeof instance.runtimeConfig === "string") {
      try {
        runtimeConfig = JSON.parse(instance.runtimeConfig) as RuntimeConfig;
      } catch {
        runtimeConfig = null;
      }
    } else {
      runtimeConfig = instance.runtimeConfig;
    }
  }
  const workspaceState = normalizeConversationWorkspaceState(runtimeConfig);
  const frozenCwd = "frozenCwd" in instance ? instance.frozenCwd : null;
  if (
    runtimeConfig &&
    workspaceState &&
    frozenCwd &&
    normalizeWorkspacePath(frozenCwd) === workspaceState.desired.cwd
  ) {
    runtimeConfig = {
      ...runtimeConfig,
      workspaceState: {
        ...workspaceState,
        applied: workspaceState.desired,
        appliedRevision: workspaceState.revision,
        error: undefined,
      },
    };
  }
  return {
    ...normalizedInstance,
    providerSessionId,
    title: threadTitle ?? "",
    runtimeConfig,
  };
}

/**
 * A list/search snapshot is a *read model*: it can be older than the registry
 * entry the columns are rendering (stale `threadId`, blanked title, dropped
 * `runtimeConfig`). Opening a row may only fill facts the registry still
 * misses — never overwrite them — and must return the existing object when
 * nothing is missing, because a replaced instance re-renders the conversation
 * surface of every column showing it.
 */
export function mergeConversationSnapshot(
  existing: AgentConversationInstance,
  snapshot: AgentConversationInstance,
): AgentConversationInstance {
  const threadId = existing.threadId ?? snapshot.threadId;
  const providerSessionId = existing.providerSessionId ?? snapshot.providerSessionId ?? null;
  const runtimeConfig = existing.runtimeConfig ?? snapshot.runtimeConfig ?? null;
  const title = existing.title?.trim() ? existing.title : snapshot.title || existing.title;
  const hasMessages = existing.hasMessages || snapshot.hasMessages;
  if (
    threadId === existing.threadId
    && providerSessionId === (existing.providerSessionId ?? null)
    && runtimeConfig === (existing.runtimeConfig ?? null)
    && title === existing.title
    && hasMessages === existing.hasMessages
  ) {
    return existing;
  }
  return {
    ...existing,
    threadId,
    providerSessionId,
    runtimeConfig,
    title,
    ...(hasMessages === undefined ? {} : { hasMessages }),
  };
}

export interface ConversationSlice {
  conversationRegistry: AgentConversationRegistry;
  setConversationRegistry(
    updater: (registry: AgentConversationRegistry) => AgentConversationRegistry,
  ): void;
  /**
   * Register a conversation that arrived from a read model (list page, search
   * hit, file-tree row). Idempotent: an already-registered conversation is only
   * completed with missing facts, and an unchanged one keeps its identity.
   */
  ensureInstance(snapshot: AgentConversationInstance): AgentConversationInstance;
  hydrateFromBackend(): Promise<void>;
  hydrateInstance(instanceId: string): Promise<AgentConversationInstance | null>;
  createInstance(input: CreateAgentConversationInstanceInput): AgentConversationInstance;
  upsertInstance(
    instanceId: string,
    patch: Partial<Omit<AgentConversationInstance, "instanceId" | "createdAt">>,
  ): AgentConversationInstance;
  setRuntimeConfig(instanceId: string, patch: RuntimeConfigPatch): void;
  persistInstanceAndWait(instanceId: string): Promise<void>;
  getInstance(instanceId: string | null | undefined): AgentConversationInstance | null;
  updateThread(
    instanceId: string,
    patch: { threadId?: string | null; agentType?: AgentTypeKey; title?: string },
  ): AgentConversationInstance | null;
  recoverLegacyEmbeddedConversationAfterMissingSession(
    threadId: string,
  ): Promise<AgentConversationInstance | null>;
  initializeThread(
    instanceId: string,
    patch: {
      threadId: string;
      agentType: AgentTypeKey;
      title: string;
      source: AgentConversationSource;
      runtimeConfig?: RuntimeConfig | null;
    },
  ): Promise<AgentConversationInstance>;
  renameInstance(instanceId: string, title: string): void;
  removeInstance(instanceId: string): void;
  removeInstancesForThread(threadId: string): void;
  removeInstancesForThreadAndWait(threadId: string): Promise<void>;
  bindProviderSessionId(
    threadId: string,
    providerSessionId: string,
    agentType: AgentTypeKey,
  ): string | null;
  findByThreadId(threadId: string): AgentConversationInstance | null;
}

export function createConversationSlice(
  set: SessionSet,
  get: SessionGet,
): ConversationSlice {
  return {
    conversationRegistry: EMPTY_AGENT_CONVERSATION_REGISTRY,
    setConversationRegistry: (updater) =>
      set((state) => ({
        conversationRegistry: updater(state.conversationRegistry),
      })),
    ensureInstance: (snapshot) => {
      const existing = get().conversationRegistry.instances[snapshot.instanceId];
      if (!existing) {
        set((state) => ({
          conversationRegistry: {
            ...state.conversationRegistry,
            instances: {
              ...state.conversationRegistry.instances,
              [snapshot.instanceId]: snapshot,
            },
          },
        }));
        return snapshot;
      }
      const merged = mergeConversationSnapshot(existing, snapshot);
      if (merged === existing) return existing;
      set((state) => ({
        conversationRegistry: {
          ...state.conversationRegistry,
          instances: {
            ...state.conversationRegistry.instances,
            [snapshot.instanceId]: merged,
          },
        },
      }));
      return merged;
    },
    hydrateFromBackend: async () => {
      try {
        const instances = await agentClient.listConversationInstances();
        set((state) => {
          const next = { ...state.conversationRegistry.instances };
          for (const instance of instances) {
            const normalized = normalizeBackendInstance(instance);
            if (deletedInstanceIds.has(normalized.instanceId)) continue;
            const existing = next[normalized.instanceId];
            const hydrated =
              existing && normalized.title === "" && existing.threadId == null
                ? { ...normalized, title: existing.title }
                : normalized;
            if (!existing || normalized.updatedAt >= existing.updatedAt) {
              next[normalized.instanceId] = hydrated;
            }
          }
          return { conversationRegistry: { instances: next } };
        });
      } catch (error) {
        logger.error('Failed to hydrate instances', { error });
      }
    },
    hydrateInstance: async (instanceId) => {
      try {
        const backend = await agentClient.getConversationInstance(instanceId);
        if (!backend || deletedInstanceIds.has(instanceId)) return null;
        const normalized = normalizeBackendInstance(backend);
        set((state) => {
          const existing = state.conversationRegistry.instances[instanceId];
          if (existing && existing.updatedAt > normalized.updatedAt) return state;
          return {
            conversationRegistry: {
              instances: {
                ...state.conversationRegistry.instances,
                [instanceId]: normalized,
              },
            },
          };
        });
        return normalized;
      } catch (error) {
        logger.error('Failed to hydrate instance', { error });
        throw error;
      }
    },
    createInstance: (input) => {
      const now = Date.now();
      const instance: AgentConversationInstance = {
        instanceId: createConversationInstanceId(),
        agentType: input.agentType,
        title: normalizeTitle(input.title),
        threadId: input.threadId ?? null,
        runtimeConfig: input.runtimeConfig ?? null,
        source: input.source,
        createdAt: now,
        updatedAt: now,
      };
      deletedInstanceIds.delete(instance.instanceId);
      get().setConversationRegistry((registry) => ({
        ...registry,
        instances: { ...registry.instances, [instance.instanceId]: instance },
      }));
      // A card mounted before its first send has neither product thread nor
      // title. Keep that provisional identity in memory; initializeThread
      // performs the single awaited SQLite upsert once both values exist.
      if (instance.threadId || instance.title) {
        persistConversationInstance(instance);
      }
      return instance;
    },
    upsertInstance: (instanceId, patch) => {
      const existing = get().conversationRegistry.instances[instanceId];
      const now = nextUpdatedAt(existing);
      const nextInstance: AgentConversationInstance = {
        instanceId,
        agentType: patch.agentType ?? existing?.agentType ?? DEFAULT_AGENT_TYPE_KEY,
        title:
          patch.title !== undefined
            ? normalizeTitle(patch.title)
            : existing?.title ?? "",
        threadId: patch.threadId ?? existing?.threadId ?? null,
        providerSessionId: patch.threadId && patch.threadId !== existing?.threadId
          ? null : existing?.providerSessionId ?? null,
        runtimeConfig:
          patch.runtimeConfig !== undefined
            ? patch.runtimeConfig
            : existing?.runtimeConfig ?? null,
        source: patch.source ?? existing?.source ?? { kind: "dedicated" },
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      deletedInstanceIds.delete(instanceId);
      get().setConversationRegistry((registry) => ({
        ...registry,
        instances: { ...registry.instances, [instanceId]: nextInstance },
      }));
      persistConversationInstance(nextInstance);
      return nextInstance;
    },
    setRuntimeConfig: (instanceId, patch) => {
      const existing = get().conversationRegistry.instances[instanceId];
      if (!existing) return;
      const runtimeConfig: RuntimeConfig = { ...(existing.runtimeConfig ?? {}) };
      for (const key of Object.keys(patch) as (keyof RuntimeConfigPatch)[]) {
        const value = patch[key];
        if (value !== undefined) {
          (runtimeConfig as Record<string, unknown>)[key] = value;
        }
      }
      const nextInstance = {
        ...existing,
        runtimeConfig,
        updatedAt: nextUpdatedAt(existing),
      };
      get().setConversationRegistry((registry) => ({
        ...registry,
        instances: { ...registry.instances, [instanceId]: nextInstance },
      }));
      persistConversationInstance(nextInstance);
    },
    persistInstanceAndWait: async (instanceId) => {
      const instance = get().getInstance(instanceId);
      if (!instance) return;
      await persistConversationInstanceAndWait(instance);
    },
    getInstance: (instanceId) =>
      instanceId ? get().conversationRegistry.instances[instanceId] ?? null : null,
    updateThread: (instanceId, patch) => {
      const existing = get().conversationRegistry.instances[instanceId];
      if (!existing) return null;
      const nextInstance: AgentConversationInstance = {
        ...existing,
        agentType: patch.agentType ?? existing.agentType,
        title: patch.title !== undefined ? normalizeTitle(patch.title) : existing.title,
        threadId:
          patch.threadId !== undefined ? patch.threadId : existing.threadId,
        providerSessionId: patch.threadId !== undefined && patch.threadId !== existing.threadId
          ? null : existing.providerSessionId ?? null,
        updatedAt: nextUpdatedAt(existing),
      };
      get().setConversationRegistry((registry) => ({
        ...registry,
        instances: { ...registry.instances, [instanceId]: nextInstance },
      }));
      persistConversationInstance(nextInstance);
      return nextInstance;
    },
    recoverLegacyEmbeddedConversationAfterMissingSession: async (threadId) => {
      const stale = get().findByThreadId(threadId);
      if (!stale || stale.source.kind !== "thread-card" || stale.threadId !== threadId) {
        return null;
      }

      // Keep the legacy embedded conversation identity so any already-open detail surface
      // follows the reset. External sessions need a fresh local product id;
      // the default id is derived from instanceId and would resolve to the
      // same deleted provider session after a reset.
      const nextThreadId = createFreshExternalAgentThreadId(
        stale.agentType,
        stale.instanceId,
      );
      const updated = get().updateThread(stale.instanceId, {
        threadId: nextThreadId,
        title: "",
      });
      if (!updated) return null;
      await get().persistInstanceAndWait(stale.instanceId);
      return get().getInstance(stale.instanceId);
    },
    initializeThread: async (instanceId, patch) => {
      const existing = get().conversationRegistry.instances[instanceId];
      const now = nextUpdatedAt(existing);
      const nextInstance: AgentConversationInstance = {
        instanceId,
        agentType: patch.agentType,
        title: existing?.title || normalizeTitle(patch.title),
        threadId: existing?.threadId ?? patch.threadId,
        providerSessionId: existing?.providerSessionId ?? null,
        runtimeConfig: existing?.runtimeConfig ?? patch.runtimeConfig ?? null,
        source: patch.source,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      deletedInstanceIds.delete(instanceId);
      set((state) => ({
        conversationRegistry: {
          instances: {
            ...state.conversationRegistry.instances,
            [instanceId]: nextInstance,
          },
        },
      }));
      try {
        const persisted = await persistConversationInstanceAndWait(nextInstance);
        // Recovery persists a blank product row before the first send. The
        // instance upsert uses INSERT OR IGNORE for thread titles, so seed
        // that existing row explicitly once the first prompt is available.
        if (!persisted.title && nextInstance.title && persisted.threadId) {
          await agentClient.updateThreadTitle(
            persisted.threadId, nextInstance.title, nextInstance.agentType,
          );
          persisted.title = nextInstance.title;
        }
        set((state) => ({
          conversationRegistry: {
            instances: {
              ...state.conversationRegistry.instances,
              [instanceId]:
                (state.conversationRegistry.instances[instanceId]?.updatedAt ?? 0) >
                nextInstance.updatedAt
                  ? state.conversationRegistry.instances[instanceId]
                  : persisted,
            },
          },
        }));
        return persisted;
      } catch (error) {
        set((state) => {
          if (state.conversationRegistry.instances[instanceId] !== nextInstance) {
            return state;
          }
          if (existing) {
            return {
              conversationRegistry: {
                instances: {
                  ...state.conversationRegistry.instances,
                  [instanceId]: existing,
                },
              },
            };
          }
          const { [instanceId]: _removed, ...instances } =
            state.conversationRegistry.instances;
          return { conversationRegistry: { instances } };
        });
        throw error;
      }
    },
    renameInstance: (instanceId, title) => {
      const nextTitle = normalizeTitle(title);
      const existing = get().conversationRegistry.instances[instanceId];
      if (!nextTitle || !existing || existing.title === nextTitle) return;
      const nextInstance = {
        ...existing,
        title: nextTitle,
        updatedAt: nextUpdatedAt(existing),
      };
      set((state) => ({
        conversationRegistry: {
          instances: {
            ...state.conversationRegistry.instances,
            [instanceId]: nextInstance,
          },
        },
      }));
      persistConversationInstance(nextInstance);
    },
    removeInstance: (instanceId) => {
      markInstanceDeleted(instanceId);
      set((state) => {
        if (!state.conversationRegistry.instances[instanceId]) return state;
        const { [instanceId]: _removed, ...instances } =
          state.conversationRegistry.instances;
        return { conversationRegistry: { instances } };
      });
      deletePersistedInstance(instanceId);
    },
    removeInstancesForThread: (threadId) => {
      void get().removeInstancesForThreadAndWait(threadId);
    },
    removeInstancesForThreadAndWait: async (threadId) => {
      const removedIds: string[] = [];
      set((state) => ({
        conversationRegistry: {
          instances: Object.fromEntries(
            Object.entries(state.conversationRegistry.instances).filter(
              ([instanceId, instance]) => {
                const remove = instance.threadId === threadId;
                if (remove) {
                  removedIds.push(instanceId);
                  markInstanceDeleted(instanceId);
                }
                return !remove;
              },
            ),
          ),
        },
      }));
      get().removeThreadProjection(threadId);
      for (const instanceId of removedIds) {
        deletePersistedInstance(instanceId);
      }
      await deletePersistedInstancesForThread(threadId);
    },
    bindProviderSessionId: (threadId, providerSessionId, agentType) => {
      const instance = get().findByThreadId(threadId);
      get().applySessionResolved({
        kind: "session_resolved",
        agentType,
        threadId,
        sessionId: providerSessionId,
        runId: `${threadId}-session-resolved`,
        timestamp: Date.now(),
      });
      return instance?.instanceId ?? null;
    },
    findByThreadId: (threadId) =>
      Object.values(get().conversationRegistry.instances).find(
        (instance) => instance.threadId === threadId,
      ) ?? null,
  };
}
