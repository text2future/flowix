import { create } from 'zustand';
import type { WorkspaceColumnId } from '../model/surface-contract';

type Owned<T> = { owner: object; value: T };
interface HeaderState {
  scrolled: Partial<Record<WorkspaceColumnId, Owned<boolean>>>;
}
const useHeaderState = create<HeaderState>(() => ({ scrolled: {} }));

export function reportWorkspaceHeaderScrolled(host: WorkspaceColumnId, owner: object, value: boolean) {
  const previous = useHeaderState.getState().scrolled[host];
  if (previous?.owner === owner && previous.value === value) return;
  useHeaderState.setState((state) => ({ scrolled: { ...state.scrolled, [host]: { owner, value } } }));
}
export function clearWorkspaceHeaderScrolled(host: WorkspaceColumnId, owner: object) {
  if (useHeaderState.getState().scrolled[host]?.owner !== owner) return;
  useHeaderState.setState((state) => ({ scrolled: { ...state.scrolled, [host]: undefined } }));
}
export function getWorkspaceHeaderScrolled(host: WorkspaceColumnId) {
  return useHeaderState.getState().scrolled[host]?.value ?? false;
}
export function useWorkspaceHeaderScrolled(host: WorkspaceColumnId) {
  return useHeaderState((state) => state.scrolled[host]?.value ?? false);
}
