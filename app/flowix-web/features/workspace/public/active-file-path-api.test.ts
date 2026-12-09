import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { useWorkspaceSessionStore } from '../store/workspace-session-store';
import { useActiveFilePath } from './active-file-path-api';

it('tracks only the file in the middle column, including after swapping columns', async () => {
  const store = useWorkspaceSessionStore.getState();
  store.reset();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  function Selection() {
    return createElement('span', null, useActiveFilePath() ?? 'none');
  }
  const file = (path: string) => ({ kind: 'external' as const, path, scopePath: '/notes', transitionId: null });
  try {
    await act(async () => root.render(createElement(Selection)));
    await act(async () => {
      store.commitTarget('column-1', file('/notes/middle.md'));
      store.commitTarget('column-2', file('/notes/right.md'));
      store.setBrowserLayout({ visible: true });
    });
    expect(host.textContent).toBe('/notes/middle.md');
    await act(async () => store.commitTarget('column-1', { kind: 'agent-conversation', instanceId: 'chat' }));
    expect(host.textContent).toBe('none');
    await act(async () => store.swapColumnContents());
    expect(host.textContent).toBe('/notes/right.md');
  } finally {
    await act(async () => root.unmount());
    host.remove();
    store.reset();
  }
});
