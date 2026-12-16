import { isFolderCollectionIndexPath } from '@/lib/collection-file-kind';

import { DialogFooter } from '@shared/ui/dialog-footer';
import { Button } from '@shared/ui/button';
import { useState } from 'react';
import { isHtmlFilePath } from '@features/content/public/content-api';
import { Code2, Copy, Ellipsis, FolderOpen, Link, SwatchBook, Trash2 } from 'lucide-react';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@shared/ui/dropdown-menu';
import { Tooltip } from '@shared/ui/tooltip';
import { POPUP_SEPARATOR_CLASS } from '@shared/ui/popup-separator';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@shared/ui/dialog';
import { CollectionDisplayMenuItems } from '@features/collection/public/header-api';
import { useI18n, type I18nParams } from '@/lib/i18n';
import { DocumentTypographyMenu } from './document-typography-menu';
import { DocumentMetadataFooter } from './document-metadata-footer';
import { NoteColorPicker } from './document-titlebar-controls';
import { VersionHistorySubmenu, formatVersionTime } from './document-version-history-menu';
import { DocumentExportSubmenu } from './document-export-submenu';
import { useDocumentTitlebarActions } from './use-document-titlebar-actions';
import { NoteShareControl } from './note-share-control';
import { documentIdentityFromFile } from '../store/document-identity';
import { saveDocumentPath } from '../store/document-session-service';
import type { DocumentTitlebarProps, DocumentTitlebarTarget } from './document-titlebar-model';
import type { DocumentEditorMode } from '@features/document/store/document-editor-view-store';

export function DocumentTitlebarActions({
  target,
  iconButtonClass,
  capabilities,
  actions,
  collectionDisplay,
  showEditorFontSwitcher = false,
  showEditorModeToggle = false,
  editorMode = 'rich',
  onSetEditorMode,
  visible = true,
  showColorPicker = true,
}: {
  target: DocumentTitlebarTarget;
  iconButtonClass: string;
  capabilities: DocumentTitlebarProps['contentCapabilities'];
  actions: DocumentTitlebarProps['actions'];
  collectionDisplay?: DocumentTitlebarProps['collectionDisplay'];
  showEditorFontSwitcher?: boolean;
  showEditorModeToggle?: boolean;
  editorMode?: DocumentEditorMode;
  onSetEditorMode?: (mode: DocumentEditorMode) => void;
  visible?: boolean;
  showColorPicker?: boolean;
}) {
  const {
    copyFullText: canCopyFullText, memoColors: canEditColors, exportContent: canExportContent,
    saveAsTemplate: canSaveAsTemplate, versionHistory: canViewVersionHistory,
  } = capabilities;
  const {
    onCopyFullText, onExportMarkdown, onExportWord,
    onExportPdf, onSaveAsTemplate, onDeleteExternalFile,
  } = actions;
  const { t, language } = useI18n();
  const {
    colors, changeColors, fontSwitch, selectedFontSizeMode, setEditorFontSizeMode,
    confirmVersion, setConfirmVersion, restoringVersionId, versionRefreshKey,
    restorePathVersion, copyFolderPath, copyDocumentPath, revealFile,
  } = useDocumentTitlebarActions(target);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const collectionDisplayIndexPath = collectionDisplay?.indexPath;
  const filePath = target.fileIdentity.path;
  const indexable = target.indexable;
  const showCollectionPathActions = !collectionDisplay?.isMultidimensionalTable;
  const folderCollection = isFolderCollectionIndexPath(collectionDisplayIndexPath);
  const hideDeleteAction = folderCollection || target.isOutsideCurrentNotebook;
  const itemClass = 'group h-7 items-center justify-start gap-2 rounded-lg px-2 py-0 text-left hover:bg-[var(--hover-bg)] hover:text-[var(--foreground)]';
  const handleCopyPath = () => folderCollection ? copyFolderPath() : copyDocumentPath();

  if (!visible) return null;

  return (
    <>
    {showColorPicker && canEditColors && (
      <NoteColorPicker colors={colors} iconButtonClass={iconButtonClass}
        onChange={changeColors} />
    )}
    <NoteShareControl
      key={filePath}
      filePath={filePath}
      iconButtonClass={iconButtonClass}
      flushDocument={() => saveDocumentPath(
        documentIdentityFromFile(target.fileIdentity), filePath, target.scopePath,
      )}
    />
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Tooltip content={t('document.titlebar.moreTooltip')}>
          <button
            type="button"
            className={iconButtonClass}
            aria-label={t('document.titlebar.moreTooltip')}
          >
            <Ellipsis className="h-4 w-4" />
          </button>
        </Tooltip>
      </DropdownMenuTrigger>
      <DropdownMenuContent scrollerClassName="space-y-0.5" align="end" className="w-[208px] rounded-xl border-[var(--border-popup)] p-1 shadow-[0_4px_24px_-3px_rgb(0_0_0_/_0.24)]">
        <DocumentMetadataFooter target={target} />
        <div role="separator" aria-hidden="true" className={POPUP_SEPARATOR_CLASS} />
        {collectionDisplay && <>
          <CollectionDisplayMenuItems {...collectionDisplay} />
          <div role="separator" aria-hidden="true" className={POPUP_SEPARATOR_CLASS} />
        </>}
        {showEditorFontSwitcher && (
          <DocumentTypographyMenu
            fontMode={fontSwitch.fontMode}
            downloadingMode={fontSwitch.downloadingMode}
            onSelectFont={(mode) => { void fontSwitch.selectFontMode(mode); }}
            fontSizeMode={selectedFontSizeMode}
            onSelectFontSize={setEditorFontSizeMode}
            triggerClassName={itemClass}
          />
        )}
        {showCollectionPathActions && <DropdownMenuItem onClick={() => void handleCopyPath()} className={itemClass}>
          <Link className="h-4 w-4" /> {t('memo.fileTree.copyPath')}
        </DropdownMenuItem>}
        {canCopyFullText && (
          <DropdownMenuItem onClick={onCopyFullText} className={itemClass}>
            <Copy className="h-4 w-4" /> {t('document.action.copyFullText')}
          </DropdownMenuItem>
        )}
        {showCollectionPathActions && <DropdownMenuItem
          onClick={() => { void revealFile(); }}
          className={itemClass}
        >
          <FolderOpen className="h-4 w-4" /> {t('document.file.reveal')}
        </DropdownMenuItem>}
        {showEditorModeToggle && (
          <DropdownMenuItem
            onClick={() => onSetEditorMode?.(editorMode === 'source' ? 'rich' : 'source')}
            className={itemClass}
          >
            <Code2 className="h-4 w-4" />
            {t(editorMode === 'source'
              ? isHtmlFilePath(filePath) ? 'htmlResource.previewMode' : 'document.action.richTextMode'
              : 'document.action.sourceMode')}
          </DropdownMenuItem>
        )}
        {(canSaveAsTemplate || canExportContent) && (
          <>
            <div role="separator" aria-hidden="true" className={POPUP_SEPARATOR_CLASS} />
            {canSaveAsTemplate && (
              <DropdownMenuItem onClick={onSaveAsTemplate} className={itemClass}>
                <SwatchBook className="h-4 w-4" /> {t('document.action.saveAsTemplate')}
              </DropdownMenuItem>
            )}
            {canExportContent && (
              <DocumentExportSubmenu
                onExportMarkdown={onExportMarkdown}
                onExportWord={onExportWord}
                onExportPdf={onExportPdf}
              />
            )}
          </>
        )}
        {canViewVersionHistory && target.notebookId && target.relativePath && (
          <>
            <VersionHistorySubmenu
              notebookId={target.notebookId}
              relativePath={target.relativePath}
              refreshKey={versionRefreshKey}
              restoringVersionId={restoringVersionId}
              onSelectVersion={setConfirmVersion}
            />
          </>
        )}
        {!hideDeleteAction && <DropdownMenuItem
          onClick={() => setConfirmDelete(true)}
          className="group h-7 items-center justify-start gap-2 rounded-lg px-2 py-0 text-left hover:bg-[var(--hover-bg)] hover:text-[var(--destructive)]"
        >
          <Trash2 className="h-4 w-4" /> {t(indexable ? 'memo.delete.confirm' : 'document.external.deleteFile')}
        </DropdownMenuItem>}
      </DropdownMenuContent>

      {!hideDeleteAction && <Dialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t(indexable ? 'memo.delete.title' : 'document.external.deleteFileTitle')}</DialogTitle>
            <DialogDescription>
              {t(indexable ? 'memo.delete.description' : 'document.external.deleteFileDescription', { name: filePath.split(/[\\/]/).pop() ?? filePath })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" onClick={() => setConfirmDelete(false)} variant="outline">
              {t('dialog.cancel')}
            </Button>
            <Button
              type="button"
              onClick={() => {
                setConfirmDelete(false);
                void onDeleteExternalFile();
              }}
              variant="destructive"
            >
              {t(indexable ? 'memo.delete.confirm' : 'document.external.deleteFileConfirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
      <Dialog open={!!confirmVersion} onOpenChange={(open) => !open && setConfirmVersion(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('document.version.confirmTitle')}</DialogTitle>
            <DialogDescription>{t('document.version.confirmDescription', {
              time: confirmVersion ? formatVersionTime(confirmVersion.createdAt, language) : '',
            } satisfies I18nParams)}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" disabled={!!restoringVersionId} onClick={() => setConfirmVersion(null)} variant="outline">
              {t('document.version.cancel')}
            </Button>
            <Button type="button" disabled={!!restoringVersionId} onClick={() => { void restorePathVersion(); }} variant="destructive">
              {t('document.version.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DropdownMenu>
    </>
  );
}
