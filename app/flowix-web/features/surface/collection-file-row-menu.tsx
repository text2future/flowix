import { useState, type ComponentProps } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import { describeError } from '@/lib/friendly-error-message';
import { collectionFileExtension } from '@/lib/collection-file-kind';
import { displayTitleFromFilename } from '@/lib/utils';
import { files, mediaResources } from '@platform/tauri/client';
import { clearWorkspaceTargetsForDeletedDirectory, renameWorkspaceFile } from '@features/workspace/public/shell-api';
import { updateNoteLinksAfterMove } from '@features/memo/public/workspace-api';
import { NotebookTreeRow } from '@features/memo/public/tree-menu-api';
import { useContextMenuContext } from '@shared/ui/context-menu';
import { NameDialog } from '@shared/ui/name-dialog';

type TreeMenuProps = Pick<ComponentProps<typeof NotebookTreeRow>,
  'item' | 'notebookPath' | 'notebookId' | 'parentPath' | 'onOpenInNewTab' |
  'onCreateNote' | 'onCreateView' | 'onCreateMediaLibrary' | 'onCreateWorkDocuments' |
  'onImportFiles' | 'onImportFolder' | 'onSetDefaultFolder' | 'isDefaultFolder' |
  'isPinnedFolder' | 'onTogglePinnedFolder' | 'pinned' | 'onTogglePinned' |
  'tableDocumentIdentity' | 'mediaLibraryIdentity' | 'workDocumentsCollection'>;

const noop = () => {};

export function CollectionFileRowMenu({ canEdit, onChange, ...treeProps }: TreeMenuProps & {
  canEdit: boolean;
  onChange: () => void;
}) {
  const { item, notebookId, notebookPath } = treeProps;
  const { t } = useI18n();
  const isFolder = item.type === 'folder';
  const [action, setAction] = useState<'rename' | 'create-folder' | null>(null);
  const [parentPath, setParentPath] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const extension = isFolder ? '' : collectionFileExtension(item.fullPath) || (/\.(?:md|markdown)$/i.exec(item.name)?.[0] ?? '');
  const currentName = extension ? item.name.slice(0, -extension.length) || displayTitleFromFilename(item.name) : item.name;
  const label = t(action === 'create-folder' ? 'memo.fileTree.newFolder' : 'memo.fileTree.rename');

  const submit = async () => {
    if (!action || !canEdit || busy) return;
    const nextName = name.trim();
    if (!nextName || (action === 'rename' && nextName === currentName)) return;
    if (/[\\/]/.test(nextName)) {
      toast.error(t('errors.ui.fileNameSeparator'));
      return;
    }
    setBusy(true);
    try {
      if (action === 'create-folder') {
        await files.createFolder(parentPath, nextName);
      } else if (isFolder) {
        const nextPath = await files.renameFolder(item.fullPath, nextName, notebookPath);
        updateNoteLinksAfterMove(item.fullPath, nextPath, true);
      } else {
        await renameWorkspaceFile({ path: item.fullPath, name: nextName + extension, scopePath: notebookPath, notebookId });
      }
      setAction(null);
      onChange();
    } catch (error) {
      toast.error(describeError(error, t, action === 'rename' ? 'errors.friendly.renameFailed' : 'memo.fileTree.createFailed'));
    } finally {
      setBusy(false);
    }
  };

  return <>
    <NotebookTreeRow
      {...treeProps}
      depth={0}
      expanded={false}
      active={false}
      selected={false}
      onToggle={noop}
      onOpen={noop}
      onPointerDown={noop}
      onRename={noop}
      menuReadOnly={!canEdit}
      renderMenuButton={({ label: buttonLabel }) => <CollectionFileRowMoreButton label={buttonLabel} />}
      onRequestRename={() => { setName(currentName); setAction('rename'); }}
      onCreateFolder={(path) => { setParentPath(path); setName(''); setAction('create-folder'); }}
      onDeleteFolder={canEdit && isFolder ? async (path) => {
        if (!await files.deleteFolder(path, notebookPath)) throw new Error('Folder deletion failed');
        await clearWorkspaceTargetsForDeletedDirectory(path).catch(console.warn);
        onChange();
      } : undefined}
      onDeleteFile={canEdit && !isFolder ? async (file) => {
        const remove = file.resourceKind === 'image' || file.resourceKind === 'video' ? mediaResources.delete : files.delete;
        const deleted = await remove(file.fullPath, notebookPath);
        if (deleted) onChange();
        return deleted;
      } : undefined}
    />
    {action && <NameDialog
      title={label}
      description={action === 'rename' ? t('collection.filesTab.renameDescription') : undefined}
      name={name}
      busy={busy}
      submitLabel={t(action === 'rename'
        ? busy ? 'memo.fileTree.renaming' : 'common.save'
        : busy ? 'memo.create.creating' : 'memo.create.confirm')}
      submitDisabled={action === 'rename' && name.trim() === currentName}
      onNameChange={setName}
      onSubmit={submit}
      onClose={() => setAction(null)}
    />}
  </>;
}

function CollectionFileRowMoreButton({ label }: { label: string }) {
  const { open, openAt } = useContextMenuContext();
  return <button
    type="button"
    aria-label={label}
    title={label}
    aria-haspopup="menu"
    aria-expanded={open}
    className="inline-flex size-7 items-center justify-center rounded-md text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"
    onClick={(event) => {
      event.stopPropagation();
      const button = event.currentTarget;
      const rect = button.getBoundingClientRect();
      openAt(rect.left, rect.bottom, button, event.detail === 0 ? 'keyboard' : 'pointer');
    }}
  ><MoreHorizontal className="size-4" aria-hidden="true" /></button>;
}
