import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { DocumentMetadataFooter } from './document-metadata-footer';
import { resolveDocumentTitlebarTarget } from './document-titlebar-model';

const io = vi.hoisted(() => ({ getFileTreeItem: vi.fn(), subscribe: vi.fn() }));
vi.mock('@platform/tauri/client/desktop', () => ({ files: { getFileTreeItem: io.getFileTreeItem } }));
vi.mock('../store/document-buffer-events', () => ({ subscribeDocumentBufferChanges: io.subscribe }));
vi.mock('@/lib/i18n', () => ({ useI18n: () => ({ language: 'zh-CN', t: (key: string) => key }) }));

it('queries only the displayed file and refreshes its business creation time after save', async () => {
  const node = document.createElement('div');
  const root = createRoot(node);
  const identity = { displayId: 'note', path: '/book/note.md' };
  const target = resolveDocumentTitlebarTarget(identity, null, '/book');
  io.getFileTreeItem.mockResolvedValue({ createdMs: Date.UTC(2011, 3), memoCreatedMs: Date.UTC(2012, 3), modifiedMs: Date.UTC(2020, 3) });
  io.subscribe.mockReturnValue(() => {});
  try {
    await act(async () => root.render(<DocumentMetadataFooter target={target} />));
    expect(io.getFileTreeItem).toHaveBeenCalledWith(identity.path);
    expect(node.textContent).toContain('2012年');
    expect(node.textContent).not.toContain('2011年');
    const notify = io.subscribe.mock.calls[0][0];
    await act(async () => notify({ displayId: 'other' }, 'save_settled'));
    expect(io.getFileTreeItem).toHaveBeenCalledTimes(1);
    await act(async () => notify(identity, 'save_settled'));
    expect(io.getFileTreeItem).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
  }
});
