import { useCallback, useMemo } from 'react';

import { collections, dialogs, type NoteEntry } from '@platform/tauri/client';
import { toast } from '@/lib/toast';
import { friendlyErrorMessage } from '@/lib/friendly-error-message';
import { useI18n } from '@/lib/i18n';
import type { CollectionAreaMenuItem } from '@shared/ui/collection-area-menu';
import { noteAreaMenuItems } from '@shared/ui/collection-area-menu-items';
import type { TableField, TableRecord } from './model';
import type { useTableSession } from './use-table-session';

type TableSession = ReturnType<typeof useTableSession>;

export interface UseTableAreaNotesInput {
  session: Pick<TableSession,
    | 'document' | 'saving' | 'setSaving' | 'loadSequenceRef' | 'isCurrentSession'
    | 'resolvedNotebookId' | 'setNotes' | 'reportSaveFailure' | 'acceptContent' | 'requestTableReload'>;
  editable: boolean;
  saving: boolean;
  notebookPath: string | null;
  noteField: TableField | undefined;
  datasetRecords: TableRecord[];
  noteForRecord: (record: TableRecord) => NoteEntry | undefined;
  /** 创建一条数据库笔记的落库实现（见 useTableNoteLinking）。 */
  createBlankNote: (title: string) => Promise<void>;
}

/**
 * 笔记视图（表格 / 画廊 / 看板 / 日历）列表区域右键菜单的全部行为：
 * 「新建笔记」= 建一条笔记并作为记录挂进当前视图；「导入笔记 .md」= 复制进集合目录再补记录。
 * 视图组件只负责把 `CollectionAreaMenu` 摆到列表区域上。
 */
export function useTableAreaNotes(input: UseTableAreaNotesInput) {
  const {
    session, editable, saving, notebookPath, noteField,
    datasetRecords, noteForRecord, createBlankNote: persistBlankNote,
  } = input;
  const { document, setSaving, loadSequenceRef, isCurrentSession, resolvedNotebookId, setNotes, reportSaveFailure, acceptContent, requestTableReload } = session;
  const { t } = useI18n();

  /** 顶栏「添加笔记」固定创建未命名笔记。 */
  const createBlankNote = useCallback(async () => {
    await persistBlankNote('未命名笔记');
  }, [persistBlankNote]);

  /** 画廊「新建卡片」沿用编号规则，保证标题不撞名。 */
  const createBlankGalleryNote = useCallback(async () => {
    const nextNoteNumber = datasetRecords.reduce((max, record) => {
      const title = noteForRecord(record)?.title ?? '';
      const match = /^未命名笔记\s+(\d+)$/.exec(title.trim());
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0) + 1;
    await persistBlankNote(`未命名笔记 ${nextNoteNumber}`);
  }, [datasetRecords, noteForRecord, persistBlankNote]);

  /**
   * 「导入笔记 .md」── 把外部 Markdown 复制到集合的保存目录（与「新建笔记」同一个落点，
   * 保证落在数据集范围内），由集合存储一次完成复制和关联，保留已导入的结果。
   */
  const importNotes = useCallback(async () => {
    if (!editable || !document || !notebookPath || !resolvedNotebookId || saving) return;
    const selected = await dialogs.selectFiles({ accept: 'markdown/*', multiple: true });
    if (!selected?.length) return;
    // 系统对话框没有 markdown 专用过滤器，这里只收 .md / .markdown，
    // 其它类型直接挡掉，避免把图片当笔记导进来。
    const markdownPaths = selected.filter((path) => /\.(md|markdown)$/i.test(path));
    if (!markdownPaths.length) {
      toast.error(t('collection.areaMenu.onlyMarkdown'));
      return;
    }
    const sequence = loadSequenceRef.current;
    setSaving(true);
    try {
      let failed = 0;
      for (const sourcePath of markdownPaths) {
        try {
          const created = await collections.importNote(resolvedNotebookId, document.collection.id, sourcePath);
          if (!isCurrentSession(sequence)) return;
          if (!created.collectionContent || !acceptContent(created.collectionContent)) requestTableReload();
          if (created.entry) setNotes((current) => [...current.filter((note) => note.relativePath !== created.notePath), created.entry!]);
          else requestTableReload();
        } catch (error) {
          failed += 1;
          console.warn('[table] importing markdown note failed', error);
        }
      }
      if (failed) toast.error(t('collection.areaMenu.importFilesFailed', { count: failed }));
    } catch (error) {
      reportSaveFailure(sequence);
      toast.error(friendlyErrorMessage(error, t, 'errors.friendly.tableSave'));
    } finally {
      if (isCurrentSession(sequence)) setSaving(false);
    }
  }, [acceptContent, document, editable, isCurrentSession, loadSequenceRef, notebookPath, reportSaveFailure, requestTableReload, resolvedNotebookId, saving, setNotes, setSaving, t]);

  const areaMenuItems: CollectionAreaMenuItem[] = useMemo(() => noteAreaMenuItems({
    t,
    onCreateNote: editable && noteField && !saving ? () => { void createBlankGalleryNote(); } : undefined,
    onImportNotes: editable && noteField && !saving ? () => { void importNotes(); } : undefined,
  }), [createBlankGalleryNote, editable, importNotes, noteField, saving, t]);

  return { createBlankNote, importNotes, areaMenuItems };
}
