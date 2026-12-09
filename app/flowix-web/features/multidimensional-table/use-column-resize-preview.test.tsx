import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { useColumnResizePreview } from './use-column-resize-preview';

it('keeps the committed width visible until the saved width is available', async () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  let finishSave!: (success: boolean) => void;
  let commit!: (view: string, field: string, width: number | null) => Promise<void>;
  function Probe() {
    const [savedWidth, setSavedWidth] = useState(100);
    const { preview, commit: commitWidth } = useColumnResizePreview(async (_view, _field, width) => {
      const success = await new Promise<boolean>((resolve) => { finishSave = resolve; });
      if (success && width !== null) setSavedWidth(width);
    });
    commit = commitWidth;
    return <span>{preview?.width ?? savedWidth}</span>;
  }
  try {
    await act(async () => root.render(<Probe />));
    let pending!: Promise<void>;
    act(() => { pending = commit('view', 'field', 240); });
    expect(container.textContent).toBe('240');
    await act(async () => { finishSave(true); await pending; });
    expect(container.textContent).toBe('240');

    act(() => { pending = commit('view', 'field', 300); });
    expect(container.textContent).toBe('300');
    await act(async () => { finishSave(false); await pending; });
    expect(container.textContent).toBe('240');
  } finally {
    act(() => root.unmount());
  }
});
