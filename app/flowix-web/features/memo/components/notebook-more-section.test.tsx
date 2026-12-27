import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { openSkillMarketUi } from '@features/surface/public/open-skill-market-ui';
import { openTodos } from '@features/surface/public/open-todos';
import { NotebookMoreSection } from './notebook-more-section';

vi.mock('@features/surface/public/open-skill-market-ui', () => ({ openSkillMarketUi: vi.fn().mockResolvedValue(true) }));
vi.mock('@features/surface/public/open-todos', () => ({ openTodos: vi.fn().mockResolvedValue(true) }));
vi.mock('@/lib/i18n', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/i18n')>(),
  useI18n: () => ({ t: (key: string) => key }),
}));
afterEach(() => { vi.clearAllMocks(); document.body.innerHTML = ''; });

it('opens the unified market at Knowledge Base without sidebar loading', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<NotebookMoreSection order={0} onHeightChange={() => {}} notebookId="nb_1" />));
    const buttons = host.querySelectorAll('button');
    expect(buttons).toHaveLength(3);
    expect(buttons[1].textContent).toBe('memo.fileTree.market');
    expect(buttons[2].textContent).toBe('todos.titletodos.beta');
    await act(async () => buttons[1].click());
    expect(openSkillMarketUi).toHaveBeenCalledWith('templates');
    await act(async () => buttons[2].click());
    expect(openTodos).toHaveBeenCalledWith('nb_1');
    expect(host.querySelector('[role="status"]')).toBeNull();
    expect(buttons[1].disabled).toBe(false);
    expect(buttons[2].disabled).toBe(false);
  } finally { await act(async () => root.unmount()); }
});
