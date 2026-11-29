import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HISTORY_READ_TIMEOUT_MS, HistoryReadTimeoutError } from './history-read-timeout';

afterEach(() => vi.useRealTimers());

const chatStoreMock = vi.hoisted(() => ({
  state: {
    externalSessionResolutions: {} as Record<string, string>,
    threadStates: {} as Record<string, { activeRunId: string | null }>,
    setActiveAgentThread: vi.fn(),
  },
}));

const sessionStoreMock = vi.hoisted(() => ({
  state: {
    sessionMeta: {
      activeThreadIds: {} as Record<string, string | undefined>,
      activeAgentTypeKey: "dsh" as const,
      threadTypes: {},
      externalSessionResolutions: {} as Record<string, string>,
      lastRunningRunsReconciledAt: null,
      threadLists: {},
      currentThreadTitles: {},
      settings: {
        agentPermissionMode: "danger-full-access" as const,
        agentCodexModel: "inherit" as const,
        agentCodexReasoningEffort: "medium" as const,
      },
    },
    threadProjections: {} as Record<string, { runs: { activeRunId: string | null } }>,
    setSessionMeta: vi.fn(),
    dispatch: vi.fn(),
    bindProviderSessionId: vi.fn(),
    stopThreadRun: vi.fn(async () => undefined),
  },
}));

vi.mock('@features/agent/store/agent-session-test-facade', () => ({
  useChatStore: {
    getState: () => chatStoreMock.state,
  },
}));

vi.mock('@features/agent/store/agent-session-store', () => ({
  useAgentSessionStore: {
    getState: () => sessionStoreMock.state,
  },
}));

vi.mock('@platform/tauri/client', () => ({
  agent: {
    getCodexSessionId: vi.fn(async () => null),
    getClaudeSessionId: vi.fn(async () => null),
  },
}));

describe('external agent runtime service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    chatStoreMock.state.externalSessionResolutions = {};
    chatStoreMock.state.threadStates = {};
    sessionStoreMock.state.sessionMeta.activeThreadIds = {};
    sessionStoreMock.state.threadProjections = {};
  });

  it('creates a stable local thread id per runtime handle', async () => {
    const {
      beginExternalAgentConversationRun,
      createExternalAgentRuntimeHandle,
    } = await import('./external-agent-runtime-service');
    const handleId = createExternalAgentRuntimeHandle();

    const firstThreadId = beginExternalAgentConversationRun(handleId, 'codex', null, 'inst-1');
    const secondThreadId = beginExternalAgentConversationRun(handleId, 'codex', null, 'inst-1');

    expect(firstThreadId).toBe('codex-local-inst-1');
    expect(secondThreadId).toBe(firstThreadId);
    // Phase 4 (2026-08-02): 真源切到 session-store.sessionMeta.activeThreadIds.
    expect(sessionStoreMock.state.setSessionMeta).toHaveBeenCalled();
  });

  it('binds the provider session to the product thread', async () => {
    const {
      applyResolvedExternalSession,
      beginExternalAgentConversationRun,
      createExternalAgentRuntimeHandle,
    } = await import('./external-agent-runtime-service');
    const handleId = createExternalAgentRuntimeHandle();
    const localThreadId = beginExternalAgentConversationRun(handleId, 'codex', null, 'inst-1');

    const didApply = applyResolvedExternalSession(
      handleId,
      localThreadId,
      'codex-real-session',
      'codex'
    );

    expect(didApply).toBe(true);
    expect(sessionStoreMock.state.bindProviderSessionId).toHaveBeenCalledWith(
      localThreadId,
      'codex-real-session',
      'codex'
    );
  });

  it('resolves local Codex and Claude ids through their runtime adapters', async () => {
    const { agent } = await import('@platform/tauri/client');
    const { resolveExternalSessionId } = await import('./external-agent-runtime-service');
    vi.mocked(agent.getCodexSessionId).mockResolvedValueOnce('codex-real-session');
    vi.mocked(agent.getClaudeSessionId).mockResolvedValueOnce('claude-real-session');

    await expect(resolveExternalSessionId('codex-local-inst-1', 'codex'))
      .resolves.toBe('codex-real-session');
    await expect(resolveExternalSessionId('claude-local-inst-1', 'claudecode'))
      .resolves.toBe('claude-real-session');

    expect(agent.getCodexSessionId).toHaveBeenCalledWith('codex-local-inst-1');
    expect(agent.getClaudeSessionId).toHaveBeenCalledWith('claude-local-inst-1');
  });

  it('waits for the same session resolution across concurrent callers', async () => {
    const { agent } = await import('@platform/tauri/client');
    const { resolveExternalSessionId } = await import('./external-agent-runtime-service');
    let release!: (value: string) => void;
    vi.mocked(agent.getCodexSessionId).mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
    const first = resolveExternalSessionId('codex-local-concurrent', 'codex');
    const second = resolveExternalSessionId('codex-local-concurrent', 'codex');
    release('shared-session');
    await expect(Promise.all([first, second])).resolves.toEqual(['shared-session', 'shared-session']);
    expect(agent.getCodexSessionId).toHaveBeenCalledTimes(1);
  });

});


it('releases the session-resolution guard after timeout so a retry can resolve', async () => {
  vi.useFakeTimers();
  const { agent } = await import('@platform/tauri/client');
  const { resolveExternalSessionId } = await import('./external-agent-runtime-service');
  let release!: (value: string) => void;
  vi.mocked(agent.getCodexSessionId).mockImplementationOnce(() => new Promise((resolve) => { release = resolve; }));
  const first = resolveExternalSessionId('codex-local-timeout-retry', 'codex');
  const expired = expect(first).rejects.toBeInstanceOf(HistoryReadTimeoutError);
  await vi.advanceTimersByTimeAsync(HISTORY_READ_TIMEOUT_MS);
  await expired;
  vi.mocked(agent.getCodexSessionId).mockResolvedValueOnce('retry-session');
  await expect(resolveExternalSessionId('codex-local-timeout-retry', 'codex')).resolves.toBe('retry-session');
  release('late-session');
  await vi.advanceTimersByTimeAsync(0);
  expect(sessionStoreMock.state.bindProviderSessionId).not.toHaveBeenCalledWith(
    'codex-local-timeout-retry', 'late-session', 'codex',
  );
});
