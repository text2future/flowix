import { useSyncExternalStore } from 'react';

type FolderLayout = 'list' | 'gallery';
const storageKey = 'flowix:folder:layout';
const listeners = new Set<() => void>();
let sessionLayout: FolderLayout | undefined;

function readLayout(): FolderLayout {
  if (sessionLayout) return sessionLayout;
  try {
    return window.localStorage.getItem(storageKey) === 'gallery' ? 'gallery' : 'list';
  } catch {
    return 'list';
  }
}

function notify() {
  listeners.forEach((listener) => listener());
}

function handleStorage(event: StorageEvent) {
  if (event.key !== storageKey && event.key !== null) return;
  sessionLayout = undefined;
  notify();
}

function subscribe(listener: () => void) {
  if (!listeners.size) window.addEventListener('storage', handleStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', handleStorage);
  };
}

function setLayout(layout: FolderLayout) {
  try {
    window.localStorage.setItem(storageKey, layout);
    sessionLayout = undefined;
  } catch {
    // Keep open folders in sync even when storage is unavailable.
    sessionLayout = layout;
  }
  notify();
}

export function useFolderLayout() {
  const layout = useSyncExternalStore(subscribe, readLayout, readLayout);
  return [layout, setLayout] as const;
}
