import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useUserSettingsStore } from '../store/user-settings-store';
import { MemoryPreferencesTab } from './memory';

vi.mock('@platform/tauri/client', () => ({
  preferences: { patch: vi.fn(async () => undefined) },
}));
vi.mock('@phosphor-icons/react', () => ({ TrashIcon: () => null }));

function edit(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = Object.getPrototypeOf(field);
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

it('keeps the built-in purpose visible after renaming and restores a cleared path on blur', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const initial = useUserSettingsStore.getState();
  try {
    await act(async () => root.render(<MemoryPreferencesTab />));
    const name = host.querySelector<HTMLTextAreaElement>('#ai-memory-name-output')!;
    const path = host.querySelector<HTMLInputElement>('#ai-memory-path-output')!;
    const original = name.value;
    expect(path.value).toBe('Output/');
    await act(async () => edit(name, 'Final reports'));
    expect(name.value).toBe('Final reports');
    expect(name.parentElement?.querySelector('span')?.textContent).toBe(original);
    await act(async () => path.focus());
    await act(async () => edit(path, 'Reports'));
    expect(path.value).toBe('Reports');
    await act(async () => edit(path, ''));
    await act(async () => path.blur());
    expect(path.value).toBe('Output/');
  } finally {
    await act(async () => root.unmount());
    await useUserSettingsStore.getState().flushPending();
    useUserSettingsStore.setState(initial);
    host.remove();
  }
});
