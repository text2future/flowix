import { useEffect, useMemo, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { AgentIcon } from '@features/agent/public/icon-api';
import { getWorkspaceAgentConversationTypes } from '@features/agent/public/workspace-session-api';
import { CollectionResourceIcon } from '@features/collection/public/appearance-api';
import { ContentIcon, isMarkdownFilePath } from '@features/content/public/content-api';
import { useNotebooks } from '@features/memo/public/notebook-api';
import { historyEntryLocation, useWorkspaceSessionHistory, type SessionNavigationEntry } from '@features/workspace/public/session-navigation-api';
import type { WorkspaceColumnId } from '@features/workspace/public/surface-api';
import { PopupScrollArea } from '@shared/ui/popup-scroll-area';
import { TREE_ICON_COLOR_CLASS } from '@shared/ui/tree-icon-color';
import { collectionFileKind } from '@/lib/collection-file-kind';
import { NotebookNoteResourceIcon } from '@features/memo/public/tree-metadata-api';
import { useI18n } from '@/lib/i18n';
import { joinNotebookMemoPath, notebookForPath } from '@/lib/path';
import { displayTitleFromFilename } from '@/lib/utils';
import { useTodoDocumentTitlesVersion } from '@shared/lib/todo-document';
import type { AgentTypeKey } from '@/types/agent';

const ICON_CLASS = 'h-4 w-4';

function HistoryEntryIcon({ target, location, agentType, notebooks }: {
  target: SessionNavigationEntry['target']; location: string | null; agentType?: AgentTypeKey;
  notebooks: ReturnType<typeof useNotebooks>;
}) {
  if (target.kind === 'agent-conversation') {
    return agentType ? <AgentIcon typeKey={agentType} className={`${ICON_CLASS} object-contain`} />
      : <MessageSquare className={ICON_CLASS} />;
  }
  if (target.kind === 'web') return <ContentIcon content={{ kind: 'web' }} className={ICON_CLASS} />;
  const notebookId = 'notebookId' in target ? target.notebookId : null;
  const notebook = notebooks.find((book) => book.id === notebookId)
    ?? (location ? notebookForPath(location, notebooks) : undefined);
  const scopePath = 'notebookPath' in target ? target.notebookPath : 'scopePath' in target ? target.scopePath : null;
  const notebookPath = scopePath || notebook?.path || null;
  const className = `${ICON_CLASS} object-contain ${TREE_ICON_COLOR_CLASS}`;
  if (target.kind === 'folder-collection' || (target.kind === 'file-browser' && !target.activeFilePath)) {
    return location
      ? <CollectionResourceIcon folderPath={location} notebookPath={notebookPath}
          notebookId={notebookId ?? notebook?.id} className={className} />
      : <ContentIcon content={{ kind: 'folder' }} className={ICON_CLASS} />;
  }

  const isCollection = target.kind === 'collection' || target.kind === 'table' || target.kind === 'media-library'
    || target.kind === 'collection-reference' || (target.kind === 'file-browser' && Boolean(target.collectionDisplay || target.collectionType))
    || Boolean(collectionFileKind(location));
  if (isCollection) {
    const filePath = target.kind === 'collection-reference' && !target.filePath && notebookPath
      ? joinNotebookMemoPath(notebookPath, target.relativePathHint) : location;
    return <CollectionResourceIcon filePath={filePath} notebookPath={notebookPath} className={className} loadWhenVisible />;
  }
  if (!location) return null;
  return isMarkdownFilePath(location) ? <NotebookNoteResourceIcon path={location} className={`${ICON_CLASS} object-contain`} />
    : <ContentIcon content={{ kind: 'file', path: location }} className={ICON_CLASS} />;
}

export function WorkspaceHeaderHistoryList({ columnId, onSelect }: {
  columnId: WorkspaceColumnId;
  onSelect: (direction: 'back' | 'forward', entryId: string) => Promise<void>;
}) {
  const { t } = useI18n();
  const history = useWorkspaceSessionHistory(columnId);
  const notebooks = useNotebooks();
  // Task document titles resolve once the task list or document is opened.
  useTodoDocumentTitlesVersion();
  const instanceIds = useMemo(() => [...new Set([...history.back, ...history.forward].flatMap(({ target }) => (
    target.kind === 'agent-conversation' ? [target.instanceId] : []
  )))], [history]);
  const [agentTypes, setAgentTypes] = useState<ReadonlyMap<string, AgentTypeKey>>(() => new Map());
  useEffect(() => {
    if (instanceIds.length === 0) return;
    let active = true;
    void getWorkspaceAgentConversationTypes(instanceIds).then((types) => {
      if (active) setAgentTypes(types);
    }).catch(() => {});
    return () => { active = false; };
  }, [instanceIds]);
  const groups = (['back', 'forward'] as const).map((direction) => ({
    direction,
    rows: history[direction].map((entry) => {
      const location = historyEntryLocation(entry);
      const target = entry.target;
      const fallback = target.kind === 'web' ? target.url
        : target.kind === 'collection' ? target.name
          : target.kind === 'plugin-workbench' ? target.plugin.manifest.name
            : displayTitleFromFilename(location?.replace(/[\\/]+$/, ''));
      const label = entry.title.trim() || fallback || t('document.titlebar.historyUntitled');
      return { id: entry.id, location, label, target };
    }),
  }));

  return <PopupScrollArea className="min-h-0" scrollerClassName="py-1">
    {history.back.length === 0 && history.forward.length === 0 && (
      <p className="px-3 py-1.5 text-[13px] text-[var(--muted-foreground)]">{t('document.titlebar.historyEmpty')}</p>
    )}
    {groups.map(({ direction, rows }) => rows.length > 0 && (
      <section key={direction}>
        {direction === 'forward' && <h3 className="px-3 py-1 text-xs text-[var(--muted-foreground)]">{t('document.titlebar.forward')}</h3>}
        <ul>
          {rows.map(({ id, label, location, target }) => (
            <li key={id} className="mx-1.5">
              <button type="button" title={label} onClick={() => void onSelect(direction, id)}
                className="flex h-7 w-full min-w-0 items-center rounded-lg px-1.5 text-left text-[13px] leading-[1.6] text-[color-mix(in_oklch,var(--foreground)_95%,transparent)] transition-colors hover:bg-[var(--muted)] focus-visible:bg-[var(--muted)]">
                <span aria-hidden="true" className="flex h-[18px] w-[18px] shrink-0 items-center justify-center">
                  <HistoryEntryIcon target={target} location={location} notebooks={notebooks}
                    agentType={target.kind === 'agent-conversation' ? agentTypes.get(target.instanceId) : undefined} />
                </span>
                <span className="ml-1.5 min-w-0 flex-1 truncate" dir="auto">{label}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    ))}
  </PopupScrollArea>;
}
