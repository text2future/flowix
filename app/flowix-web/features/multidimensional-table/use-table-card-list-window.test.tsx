import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { useTableCardListWindow, type CardListWindowInsertion } from './use-table-card-list-window';

it('reuses the card lookup until the list or its drag preview changes', async () => {
  const cards = [{ id: 'a' }, { id: 'b' }];
  const preview = { id: 'preview' };
  let state!: ReturnType<typeof useTableCardListWindow>;
  function Probe({ retainedRecordId, insertions }: {
    retainedRecordId?: string;
    insertions?: readonly CardListWindowInsertion<{ id: string }>[];
  }) {
    state = useTableCardListWindow({ items: cards, insertions, retainedRecordId, pageScrollRoot: null, pageScroll: false });
    return null;
  }
  const root = createRoot(document.createElement('div'));
  try {
    await act(async () => root.render(<Probe />));
    const lookup = state.itemAt;

    await act(async () => root.render(<Probe retainedRecordId="b" />));
    expect(state.itemAt).toBe(lookup);

    await act(async () => root.render(<Probe insertions={[{ index: 1, item: preview }]} />));
    expect(state.itemAt).not.toBe(lookup);
    expect([0, 1, 2].map((index) => state.itemAt(index)?.id)).toEqual(['a', 'preview', 'b']);

    await act(async () => root.render(<Probe />));
    expect(state.itemAt(1)?.id).toBe('b');
  } finally {
    act(() => root.unmount());
  }
});
