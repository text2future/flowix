/**
 * Workspace 侧需要的 Agent 会话级操作。
 *
 * 会话查询需要读 agent-session-store（约 220 个文件 / 3.3 万行）。它曾经和
 * 目录查询一起放在 `workspace-api.ts` 里静态导入，结果整个会话数据图被拖进了
 * 启动 chunk —— 而这两个函数在首屏根本不会被调用：它们只在"恢复某个 Agent
 * 会话"时发生，那是用户主动导航触发的。
 *
 * 因此 store 只能出现在函数体内部的动态 import 里。`hasWorkspaceAgentConversation`
 * 也因此变成异步：调用点本来就在 async 流程中（恢复会话）。
 */
import { normalizeAgentId, type AgentTypeKey } from '@/lib/agent-types';
import { agent } from '@platform/tauri/client';

/** Restore a persisted conversation through the Agent-owned session lifecycle. */
export async function hydrateWorkspaceAgentConversation(instanceId: string) {
  const { useAgentSessionStore } = await import('@features/agent/store/agent-session-store');
  return useAgentSessionStore.getState().hydrateInstance(instanceId);
}

/** Whether the current process already has this conversation instance in memory. */
export async function hasWorkspaceAgentConversation(instanceId: string): Promise<boolean> {
  const { useAgentSessionStore } = await import('@features/agent/store/agent-session-store');
  return useAgentSessionStore.getState().getInstance(instanceId) !== null;
}

/** Read the type for history rows without hydrating or opening a conversation. */
export async function getWorkspaceAgentConversationTypes(instanceIds: readonly string[]) {
  const { useAgentSessionStore } = await import('@features/agent/store/agent-session-store');
  const state = useAgentSessionStore.getState();
  const types = new Map<string, AgentTypeKey>();
  const missing = instanceIds.filter((id) => {
    const instance = state.getInstance(id);
    if (!instance) return true;
    types.set(id, instance.agentType);
    return false;
  });
  // A restored column can retain many visits. Limit concurrent lookups for IDs outside the registry.
  for (let start = 0; start < missing.length; start += 8) {
    await Promise.all(missing.slice(start, start + 8).map(async (id) => {
      const instance = await agent.getConversationInstance(id).catch(() => null);
      const type = normalizeAgentId(instance?.agentType);
      if (type) types.set(id, type);
    }));
  }
  return types;
}
