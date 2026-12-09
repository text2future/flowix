import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { useWorkspaceSessionStore } from '../store/workspace-session-store';
import { useActiveAgentConversationInstanceId } from './active-conversation-api';

it('tracks the middle column independently of the right column and column swaps', async () => {
  const store = useWorkspaceSessionStore.getState();
  store.reset();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  function Selection() {
    return createElement('span', null, useActiveAgentConversationInstanceId() ?? 'none');
  }
  try {
    await act(async () => root.render(createElement(Selection)));
    await act(async () => {
      store.commitTarget('column-1', { kind: 'agent-conversation', instanceId: 'middle' });
      store.commitTarget('column-2', { kind: 'agent-conversation', instanceId: 'right' });
      store.setBrowserLayout({ visible: true });
    });
    expect(host.textContent).toBe('middle');
    await act(async () => store.swapColumnContents());
    expect(host.textContent).toBe('right');
    await act(async () => store.commitTarget('column-2', { kind: 'web', url: 'https://example.com/' }));
    expect(host.textContent).toBe('none');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    store.reset();
  }
});
