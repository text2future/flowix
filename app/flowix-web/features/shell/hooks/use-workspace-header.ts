import { resolveWorkspaceHeaderModel, useWorkspaceHeaderScrolled, type WorkspaceHeaderInput } from '@features/workspace/public/header-api';
import type { WorkspaceColumnId } from '@features/workspace/public/surface-api';

export function useWorkspaceHeader(host: WorkspaceColumnId, input: WorkspaceHeaderInput) {
  const collectionScrolled = useWorkspaceHeaderScrolled(host);
  return resolveWorkspaceHeaderModel({ ...input, collectionScrolled });
}
