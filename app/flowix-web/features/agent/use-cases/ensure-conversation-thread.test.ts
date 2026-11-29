import { beforeEach, describe, expect, it, vi } from 'vitest';

const chatStoreMock = vi.hoisted(() => ({
  setActiveAgentThread: vi.fn(),
}));

const sessionStoreMock = vi.hoisted(() => ({
  setSessionMeta: vi.fn(),
  loadThreadList: vi.fn(async () => undefined),
}));

vi.mock('@features/agent/store/agent-session-test-facade', () => ({
  useChatStore: {
    getState: () => chatStoreMock,
  },
}));

vi.mock('@features/agent/store/agent-session-store', () => ({
  useAgentSessionStore: {
    getState: () => sessionStoreMock,
  },
}));

vi.mock('@features/agent/services/external-agent-runtime-service', () => ({
  beginExternalAgentConversationRun: vi.fn(() => 'codex-local-inst-1'),
}));

vi.mock('@platform/tauri/client', () => ({
  agent: {
    createThread: vi.fn(async (title: string) => ({
      threadId: 'flowix-thread-1',
      title,
      createdAt: 1,
      updatedAt: 1,
    })),
  },
}));

describe('agent conversation thread initialization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates an instance-backed local runtime thread for external agents', async () => {
    const { beginExternalAgentConversationRun } = await import('@features/agent/services/external-agent-runtime-service');
    const { ensureAgentConversationThread } = await import('./ensure-conversation-thread');

    const result = await ensureAgentConversationThread({
      prompt: 'hello codex',
      fallbackTitle: 'AI',
      typeKey: 'codex',
      currentThreadId: null,
      runtimeHandleId: 'handle-1',
      instanceId: 'inst-1',
      buildTitle: (prompt) => `Title: ${prompt}`,
    });

    expect(result).toEqual({
      threadId: 'codex-local-inst-1',
      title: 'Title: hello codex',
      typeKey: 'codex',
    });
    expect(beginExternalAgentConversationRun).toHaveBeenCalledWith(
      'handle-1',
      'codex',
      null,
      'inst-1',
    );
    expect(chatStoreMock.setActiveAgentThread).not.toHaveBeenCalled();
  });

  it('starts a DeepSeek Harness thread through the external runtime bridge', async () => {
    const { agent } = await import('@platform/tauri/client');
    const { beginExternalAgentConversationRun } = await import(
      '@features/agent/services/external-agent-runtime-service',
    );
    const { ensureAgentConversationThread } = await import('./ensure-conversation-thread');

    const result = await ensureAgentConversationThread({
      prompt: 'hello flowix',
      fallbackTitle: 'AI',
      typeKey: 'dsh',
      currentThreadId: null,
      runtimeHandleId: 'handle-1',
      instanceId: 'inst-1',
      buildTitle: (prompt) => `Title: ${prompt}`,
    });

    expect(agent.createThread).not.toHaveBeenCalled();
    expect(beginExternalAgentConversationRun).toHaveBeenCalledWith(
      'handle-1',
      'dsh',
      null,
      'inst-1',
    );
    expect(sessionStoreMock.setSessionMeta).not.toHaveBeenCalled();
    expect(sessionStoreMock.loadThreadList).not.toHaveBeenCalled();
    expect(result).toEqual({
      threadId: 'codex-local-inst-1',
      title: 'Title: hello flowix',
      typeKey: 'dsh',
    });
  });
});
