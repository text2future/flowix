import { useCallback } from 'react';
import { toast } from '@/lib/toast';
import { describeErrorNow } from '@/lib/error-copy';
import { useShallow } from 'zustand/react/shallow';
import { useMainColumnStore } from '@features/workspace/store/main-column-store';
import { columnRequestId } from '@features/workspace/store/column-navigation';
import { useBrowserColumnStore } from '@features/workspace/store/browser-column-store';
import { useWorkspaceFocusStore } from '@features/workspace/store/workspace-focus-store';
import { openSurfaceAtPosition } from './open-surface-api';

export { selectNotebook } from '@features/workspace/use-cases/workspace-navigation';
export {
  clearWorkspaceTargetForDeletedFile,
  clearWorkspaceTargetsForDeletedDirectory,
  historyEntryFromSessionTarget,
} from '@features/workspace/use-cases/workspace-navigation';
export { openSurfaceAtPosition } from './open-surface-api';
export type { OpenSurfaceAtPositionRequest } from './open-surface-api';
export { deleteMainExternalDocument } from '@features/workspace/use-cases/delete-main-external-document';
export { renameWorkspaceFile } from '../use-cases/rename-workspace-file';

export function clearBrowserColumnExternalPath(path: string): void {
  useBrowserColumnStore.getState().clearExternalPath(path);
}

export {
  BROWSER_COLUMN_DEFAULT_SPLIT_RATIO,
  BROWSER_COLUMN_MIN_WIDTH,
} from '@features/workspace/store/browser-column-store';
export type { MainColumnNavigationState } from '../store/session-legacy-projections';

export function getWorkspaceNavigationRevision(): number {
  return columnRequestId('column-1');
}

export function useShellWorkspaceViewModel() {
  const { navigation, notebookSwitchesInFlight } = useMainColumnStore(useShallow((state) => ({
    navigation: state.navigation,
    notebookSwitchesInFlight: state.notebookSwitchesInFlight,
  })));
  const browser = useBrowserColumnStore(useShallow((state) => ({
    browserColumnVisible: state.visible,
    browserColumnSplitRatio: state.splitRatio,
    setBrowserColumnSplitRatio: state.setSplitRatio,
  })));
  const focus = useWorkspaceFocusStore(useShallow((state) => ({
    focusWorkspaceColumn: state.focusColumn,
    focusedColumnId: state.focusedColumnId,
  })));
  return {
    navigation,
    notebookSwitching: notebookSwitchesInFlight > 0,
    ...browser,
    ...focus,
  };
}

export function useMainColumnTransferViewModel() {
  const target = useMainColumnStore((state) => state.navigation.target);
  const canOpenInBrowserColumn = target.kind !== 'empty'
    && target.kind !== 'plugin-workbench';
  const openInBrowserColumn = useCallback(() => {
    if (target.kind === 'empty' || target.kind === 'plugin-workbench') {
      return Promise.resolve(null);
    }
    return openSurfaceAtPosition({ index: 1, target }).catch((error: unknown) => {
      toast.error(describeErrorNow(error, 'errors.friendly.openFailed'));
      return null;
    });
  }, [target]);
  return { canOpenInBrowserColumn, openInBrowserColumn };
}
