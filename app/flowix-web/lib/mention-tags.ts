/**
 * `#标签` 候选数据的唯一来源（供编辑器 tag-mention 与属性行的 tag 值输入共用）。
 *
 * 放在 `lib` 而不是 `features/editor` 的原因：属性行的 tag 值输入属于
 * `features/document`，编辑器的自动补全属于 `features/editor`。两者都要「列出
 * 笔记本里的标签 + 按输入过滤 + 允许新建占位项」，这是一份数据访问，不是编辑器
 * 行为 —— 留在编辑器里就会逼着 `document` 反向依赖 `editor` 的扩展树。
 *
 * 缓存是模块级的，`setNotebookIdProvider` 切笔记本时调用 `invalidateMentionTags`
 * 清空。`filterMentionTags` 与查询放在同一个文件：过滤规则和「什么时候插入新建
 * 占位项」是同一件事的两个步骤，分开只会让调用方多跳一次。
 */
import { tags } from '@platform/tauri/client';

export interface MentionTagItem {
  id: string;
  name: string;
  /** 是否是「新建」占位项 */
  create: boolean;
}

function normalizeTagName(query: string): string {
  return query.trim().replace(/^#+/, '').replace(/\s+/g, '');
}

export function filterMentionTags(
  tags: readonly Pick<MentionTagItem, 'id' | 'name'>[],
  query: string,
): MentionTagItem[] {
  const normalizedName = normalizeTagName(query);
  const normalizedQuery = normalizedName.toLowerCase();
  const allTags = tags.map((tag) => ({ ...tag, create: false }));
  if (!normalizedQuery) return allTags;

  const matched = allTags.filter(
    (tag) => tag.name.toLowerCase().includes(normalizedQuery),
  );
  const exact = matched.some(
    (tag) => tag.name.toLowerCase() === normalizedQuery,
  );
  if (!exact && normalizedName) {
    matched.unshift({
      id: normalizedQuery,
      name: normalizedName,
      create: true,
    });
  }
  return matched;
}

let cachedTags: MentionTagItem[] | null = null;
let tagCachePromise: Promise<MentionTagItem[]> | null = null;
let notebookIdProvider: () => string | null = () => null;

async function fetchMentionTags(): Promise<MentionTagItem[]> {
  const response = await tags.getAll(notebookIdProvider() ?? undefined);
  return (response.tags ?? []).map((tag) => ({
    id: tag.id,
    name: tag.name,
    create: false,
  }));
}

function loadMentionTags(): Promise<MentionTagItem[]> {
  if (cachedTags) return Promise.resolve(cachedTags);
  if (!tagCachePromise) {
    tagCachePromise = fetchMentionTags()
      .then((items) => {
        cachedTags = items;
        return items;
      })
      .catch((err) => {
        console.warn('[mention-tags] load failed:', err);
        tagCachePromise = null;
        return [];
      });
  }
  return tagCachePromise;
}

export function setNotebookIdProvider(provider: () => string | null): void {
  notebookIdProvider = provider;
  invalidateMentionTags();
}

export function invalidateMentionTags(): void {
  cachedTags = null;
  tagCachePromise = null;
}

export async function queryMentionTags(query: string): Promise<MentionTagItem[]> {
  const allTags = await loadMentionTags();
  return filterMentionTags(allTags, query);
}
