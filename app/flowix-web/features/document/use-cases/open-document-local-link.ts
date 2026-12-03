import { getDocumentResourceSnapshot } from '@features/document/public/resource-context';
import { prepareLocalLinkNavigation } from '@features/editor/public/link-navigation-api';
import { NavigationCancelledError } from '@/lib/navigation-cancelled-error';
import { columnAtIndex } from '@features/workspace/public/session-api';
import { openPreparedSurfaceInColumn } from '@features/workspace/public/session-opening-api';
import { publishHeadingAnchorRequest } from '@features/document/use-cases/heading-anchor-publish';
import { isPdfPageAnchor, parsePdfPageAnchor } from './pdf-page-anchor';
import type { ResolvedEditorLocalLink } from '@features/editor/public/link-navigation-api';

/** Resolve editor path links once, then open them under the captured navigation intent. */
export async function openDocumentLocalLink(
  target: ResolvedEditorLocalLink,
  scopePath: string | null,
  documentPath?: string,
): Promise<void> {
  let path = target.path;
  // `file.pdf#page=3` 的页码锚点走 PDF 阅读器的 initialPage，而不是标题锚点通道。
  const pdfPage = parsePdfPageAnchor(target.anchor);
  const opened = await openPreparedSurfaceInColumn({
    columnId: columnAtIndex(0),
    target: { kind: 'external', path, scopePath, transitionId: null },
  }, async isCurrent => {
    const prepared = await prepareLocalLinkNavigation(target, documentPath, {
      notebooks: getDocumentResourceSnapshot().notebooks, isCurrent,
    });
    if (!prepared) throw new NavigationCancelledError('Local link navigation cancelled');
    const { location } = prepared;
    path = location.path;
    if (!location.isDirectory) {
      return {
        target: { kind: 'external', path, scopePath, transitionId: null },
        options: { markdownLocation: location, initialPage: pdfPage ?? undefined },
      };
    }
    const { notebookId, notebookPath } = location;
    return {
      target: notebookId && notebookPath ? {
        kind: 'folder-collection', folderPath: path, notebookId,
        notebookPath, folderName: path.split(/[\\/]/).filter(Boolean).pop() ?? path,
      } : {
        kind: 'file-browser', activeFilePath: null, folderPath: path,
        notebookId: null, scopePath: null, fileTreeVisible: true, fileTreeWidth: 220,
      },
    };
  });
  // 页码锚点由 PDF 阅读器消费；不要再发一条会被 slug 化的标题锚点请求。
  if (!isPdfPageAnchor(target.anchor)) {
    publishHeadingAnchorRequest(path, opened.status === 'cancelled' ? null : opened.location, target.anchor);
  }
}
