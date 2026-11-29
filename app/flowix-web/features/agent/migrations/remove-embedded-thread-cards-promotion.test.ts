import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const instance = {
    instanceId: 'agent-inst-existing',
    agentType: 'codex',
    title: 'Existing work',
    threadId: 'thread-existing',
    source: {
      kind: 'thread-card',
      notebookId: 'notebook-1',
      documentPath: 'Projects/example.md',
      relativePath: 'Projects/example.md',
    },
    createdAt: 1,
    updatedAt: 1,
  };
  const store = {
    getInstance: vi.fn(),
    findByThreadId: vi.fn(),
    ensureInstance: vi.fn(),
    upsertInstance: vi.fn(),
    persistInstanceAndWait: vi.fn(),
  };
  return {
    instance,
    store,
    agentClient: {
      getConversationInstance: vi.fn(),
      findConversationByThread: vi.fn(),
    },
  };
});

vi.mock('@features/agent/store/agent-client', () => ({ agentClient: mocks.agentClient }));
vi.mock('@features/agent/store/agent-session-store', () => ({
  useAgentSessionStore: { getState: () => mocks.store },
}));
vi.mock('@features/agent/store/conversation-slice', () => ({
  createConversationInstanceId: vi.fn(() => 'agent-inst-created'),
  normalizeBackendInstance: vi.fn((instance) => instance),
}));

import { promoteRemovedThreadCardsToConversations } from './promote-removed-thread-cards';

describe('promoteRemovedThreadCardsToConversations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.store.getInstance.mockReturnValue(mocks.instance);
    mocks.store.findByThreadId.mockReturnValue(mocks.instance);
    mocks.store.upsertInstance.mockImplementation((_id, patch) => ({
      ...mocks.instance,
      ...patch,
    }));
    mocks.store.persistInstanceAndWait.mockResolvedValue(undefined);
  });

  it('promotes an existing embedded instance to the dedicated sidebar source', async () => {
    await promoteRemovedThreadCardsToConversations([{
      instanceId: mocks.instance.instanceId,
      threadId: mocks.instance.threadId,
      agentType: 'codex',
      title: 'Existing work',
    }], 'notebook-2');

    expect(mocks.store.upsertInstance).toHaveBeenCalledWith(mocks.instance.instanceId, {
      source: {
        kind: 'dedicated',
        notebookId: 'notebook-1',
        documentPath: null,
        relativePath: null,
      },
    });
    expect(mocks.store.persistInstanceAndWait).toHaveBeenCalledWith(mocks.instance.instanceId);
  });

  it('does not rewrite an instance that is already promoted', async () => {
    const promoted = {
      ...mocks.instance,
      source: {
        kind: 'dedicated',
        notebookId: 'notebook-1',
        documentPath: null,
        relativePath: null,
      },
    };
    mocks.store.getInstance.mockReturnValue(promoted);

    await promoteRemovedThreadCardsToConversations([{
      instanceId: promoted.instanceId,
      threadId: promoted.threadId,
      agentType: 'codex',
      title: promoted.title,
    }], 'notebook-2');

    expect(mocks.store.upsertInstance).not.toHaveBeenCalled();
    expect(mocks.store.persistInstanceAndWait).not.toHaveBeenCalled();
  });

  it('deduplicates overlapping editor migrations for the same thread', async () => {
    let finishPersistence!: () => void;
    mocks.store.persistInstanceAndWait.mockImplementation(() => new Promise<void>((resolve) => {
      finishPersistence = resolve;
    }));
    const card = {
      instanceId: mocks.instance.instanceId,
      threadId: mocks.instance.threadId,
      agentType: 'codex',
      title: 'Existing work',
    };

    const first = promoteRemovedThreadCardsToConversations([card], 'notebook-1');
    const second = promoteRemovedThreadCardsToConversations([card], 'notebook-1');
    await Promise.resolve();
    expect(mocks.store.upsertInstance).toHaveBeenCalledTimes(1);
    expect(mocks.store.persistInstanceAndWait).toHaveBeenCalledTimes(1);

    finishPersistence();
    await Promise.all([first, second]);
  });
});
