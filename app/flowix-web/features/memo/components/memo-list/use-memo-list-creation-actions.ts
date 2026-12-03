import { useCallback, useState } from 'react';
import { useI18n } from '@/lib/i18n';
import { createLogger } from '@/lib/logger';
import { displayTitleFromFilename } from '@/lib/utils';
import { toast } from '@/lib/toast';
import { setDocumentProperties } from '@features/document/public/path-properties';
import type { NoteFilterCondition } from '@features/collection/public/note-filter-api';
import { useCustomFilterStore, type CustomFilter } from '@features/memo/store/custom-filter-store';
import {
  getVisibleCreateFilter,
  type ColorFilterValue,
  type ExtendedFilterType,
  type Notebook,
  useNoteStore,
} from '@features/memo/store/note-store';
import { noteRepository } from '@features/memo/services/note-repository';
import {
  appendTodoSeed,
  conditionWithColor,
  creationDefaultsFromCondition,
} from '@features/memo/services/note-creation-defaults';
import { openNotebookNote } from '@features/memo/use-cases/open-notebook-note';
import { files, notes } from '@platform/tauri/client';
import type { NoteColor } from '@/types/note-item';
import { notebookRelativeDirectoryPath } from '@/lib/path';

const logger = createLogger('memo-list');

/** 颜色筛选只有具体颜色能应用；'any' 需要挑一种、'none' 已天然满足，都不猜。 */
function creationColorFor(filter: ExtendedFilterType, color: ColorFilterValue): NoteColor | null {
  if (filter !== 'color' || color === 'any' || color === 'none') return null;
  return color;
}

/** 待办由正文派生，所以补空条目必须写文件正文。 */
async function seedEmptyTodo(path: string): Promise<void> {
  const content = await notes.readDocument(path);
  if (content === null) throw new Error('Failed to read the created note');
  const saved = await notes.writeDocument({
    filePath: path,
    content: appendTodoSeed(content),
    expectedContent: content,
  });
  if (!saved) throw new Error('Failed to add the todo item');
}

/** 把当前筛选里可应用的默认值写到新笔记上；失败要显式抛出，避免“创建了但看不见”。 */
async function applyCreationFilterDefaults(
  path: string,
  defaults: { condition: NoteFilterCondition | null; seedTodo: boolean },
): Promise<void> {
  const properties = creationDefaultsFromCondition(defaults.condition);
  if (Object.keys(properties.properties).length) {
    const saved = await setDocumentProperties(path, properties.properties, properties.types);
    if (!saved) throw new Error('Failed to apply the active filter to the new note');
  }
  if (defaults.seedTodo) await seedEmptyTodo(path);
}

async function nextUntitledNoteTitle(parentPath: string, baseTitle: string): Promise<string> {
  const children = await files.getDirChildren(parentPath);
  const existingTitles = new Set(children
    .filter((item) => item.type === 'document' && /\.(md|markdown)$/i.test(item.name))
    .map((item) => displayTitleFromFilename(item.name).trim().toLowerCase()));
  const normalizedBaseTitle = baseTitle.trim();
  if (!existingTitles.has(normalizedBaseTitle.toLowerCase())) return normalizedBaseTitle;
  let number = 1;
  while (existingTitles.has(`${normalizedBaseTitle} ${number}`.toLowerCase())) number += 1;
  return `${normalizedBaseTitle} ${number}`;
}

interface UseMemoListCreationActionsOptions {
  notebook: Notebook | null;
  activeFilter: ExtendedFilterType;
  activeTagId: string | null;
  activeCustomFilterId: string | null;
  activeCustomFilter: CustomFilter | null;
  folderMode: boolean;
  mainTargetParentPath: string | null;
  /**
   * 列表当前的筛选条件（位置 + 属性）。位置决定新笔记落点，
   * 可应用的属性规则写进新笔记，二者同源，避免两处传参漂移。
   */
  dataCondition?: NoteFilterCondition | null;
  /** 颜色筛选的当前取值；具体颜色会写进新笔记。 */
  colorFilter?: ColorFilterValue;
  loadNotebookFilters: (notebookId: string) => Promise<void>;
  setActiveFilter: (filter: ExtendedFilterType) => void;
  setSelectedTagId: (tagId: string | null) => void;
  prepareForInsert: (key: string) => void;
}

/** Owns note creation policy and its list reveal feedback. */
export function useMemoListCreationActions({
  notebook,
  activeFilter,
  activeTagId,
  activeCustomFilterId,
  activeCustomFilter,
  folderMode,
  mainTargetParentPath,
  dataCondition = null,
  colorFilter = 'any',
  loadNotebookFilters,
  setActiveFilter,
  setSelectedTagId,
  prepareForInsert,
}: UseMemoListCreationActionsOptions) {
  const { t } = useI18n();
  const [isCreatingMemo, setIsCreatingMemo] = useState(false);
  const [createdCardRevealKey, setCreatedCardRevealKey] = useState<string | null>(null);
  const handleCreatedCardRevealed = useCallback(() => setCreatedCardRevealKey(null), []);

  const handleCreateMemo = useCallback(async (
    parentRelativePathOverride?: string,
    titleOverride?: string,
  ) => {
    if (!notebook) return;
    setIsCreatingMemo(true);
    try {
      let customFilterForCreation = activeCustomFilter;
      if (activeFilter === 'custom' && activeCustomFilterId && !customFilterForCreation) {
        await loadNotebookFilters(notebook.id);
        customFilterForCreation = useCustomFilterStore.getState().filtersByNotebook[notebook.id]
          ?.find((filter) => filter.id === activeCustomFilterId) ?? null;
      }
      const shouldCreateIntoCustomFilter = activeFilter === 'custom'
        && customFilterForCreation?.documentType === 'note';
      const creationColor = creationColorFor(activeFilter, colorFilter);
      // 具体颜色可应用时保留颜色筛选，新建的笔记才会留在当前视图里。
      const createFilter = shouldCreateIntoCustomFilter
        ? 'custom'
        : creationColor ? 'color' : getVisibleCreateFilter(activeFilter);
      if (createFilter !== activeFilter) {
        setSelectedTagId(null);
        setActiveFilter(createFilter);
      }

      // 落点优先级：显式指定 > 文件树当前目录（仅文件夹视图）> 列表筛选位置
      // > 默认笔记文件夹 > 笔记本根。筛选位置必须优先于默认文件夹，否则新笔记
      // 会被当前筛选过滤掉。
      const mainTargetParentRelativePath = !folderMode || mainTargetParentPath === null
        ? null
        : notebookRelativeDirectoryPath(notebook.path, mainTargetParentPath);
      const locationRelativePath = folderMode ? null : dataCondition?.path ?? null;
      const parentRelativePath = parentRelativePathOverride
        ?? mainTargetParentRelativePath
        ?? locationRelativePath
        ?? (await files.getNotebookViewPreferences(notebook.path)).defaultCreateFolder
        ?? '';
      const notebookRoot = notebook.path.replace(/[\\/]+$/, '');
      const namingParentPath = parentRelativePath
        ? `${notebookRoot}/${parentRelativePath}`
        : notebookRoot;
      const title = titleOverride?.trim()
        || await nextUntitledNoteTitle(namingParentPath, t('memo.untitled'));
      const result = await noteRepository.create(
        activeTagId ?? undefined,
        notebook.id,
        parentRelativePath,
        title,
      );
      if (shouldCreateIntoCustomFilter && customFilterForCreation) {
        const saved = await setDocumentProperties(result.path, {
          [customFilterForCreation.key]: customFilterForCreation.value,
        });
        if (!saved) throw new Error('Failed to apply the active custom view to the new note');
      }
      // 让新建笔记满足当前筛选：属性（含颜色）按规则写入，待办筛选补一个空条目。
      await applyCreationFilterDefaults(result.path, {
        condition: conditionWithColor(dataCondition, creationColor),
        seedTodo: activeFilter === 'todos',
      });
      const shouldSelectNewMemo = createFilter === 'all'
        || createFilter === 'color'
        || (createFilter === 'tagged' && Boolean(activeTagId))
        || createFilter === 'thisWeek'
        || createFilter === 'thisMonth'
        || (createFilter === 'custom' && shouldCreateIntoCustomFilter);
      if (shouldSelectNewMemo) {
        const cardKey = `path:${notebook.id}:${result.relativePath}`;
        setCreatedCardRevealKey(cardKey);
        prepareForInsert(cardKey);
      }

      // The list query subscriber refreshes this projection after the write.
      // 颜色刚写入文件，投影也要带上，否则颜色筛选视图会把它过滤掉。
      useNoteStore.getState().upsertCreatedNote(creationColor
        ? { ...result, entry: { ...result.entry, colors: [creationColor] } }
        : result);
      const opening = shouldSelectNewMemo
        ? openNotebookNote(result.path, notebook, { initialFocus: 'title', treeReveal: 'created-note' })
        : null;
      if (opening) await opening;
    } catch (error) {
      logger.warn('create memo failed', { error, notebookId: notebook.id });
      toast.error(t('memo.list.createFailed'));
    } finally {
      setIsCreatingMemo(false);
    }
  }, [
    activeFilter,
    activeTagId,
    activeCustomFilter,
    activeCustomFilterId,
    loadNotebookFilters,
    folderMode,
    prepareForInsert,
    mainTargetParentPath,
    dataCondition,
    colorFilter,
    notebook,
    setActiveFilter,
    setSelectedTagId,
    t,
  ]);

  const handleCreateNoteInFolder = useCallback(async (parentPath?: string, title?: string) => {
    if (!notebook) return;
    if (parentPath === undefined) return handleCreateMemo(undefined, title);
    const relative = notebookRelativeDirectoryPath(notebook.path, parentPath);
    if (relative === null) {
      logger.warn('ignored note creation request outside notebook', {
        notebookId: notebook.id,
        notebookPath: notebook.path,
        parentPath,
      });
      return;
    }
    return handleCreateMemo(relative, title);
  }, [handleCreateMemo, notebook]);

  return {
    isCreatingMemo,
    createdCardRevealKey,
    handleCreatedCardRevealed,
    handleCreateMemo,
    handleCreateNoteInFolder,
  };
}
