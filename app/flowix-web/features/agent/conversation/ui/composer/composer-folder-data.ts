import { getWorkspaceAgentRepositories } from "@features/agent/public/workspace-api";
import { getSelectedNotebookId } from "@features/memo/public/selected-notebook-api";
import type { ComposerFolderReference } from "./composer-folder-controller";

/** Read the folders configured for the supplied notebook. */
export function getCurrentNotebookComposerFolders(
  notebookId: string | null | undefined = getSelectedNotebookId(),
): readonly ComposerFolderReference[] {
  if (!notebookId) return [];

  return getWorkspaceAgentRepositories(notebookId).map((repository) => ({
    path: repository.path,
    name: repository.name,
  }));
}
