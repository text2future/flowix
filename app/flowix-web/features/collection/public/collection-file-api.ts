/**
 * 集合文件的写入侧契约：创建 / 改名 / 落盘。
 *
 * 别的 feature 要动集合文件，必须走这里的动作，而不是自己拼路径调 files.* ——
 * 集合文件有元数据与 index 的一致性约束（见 mutations.ts 的 collectionNotebookId），
 * 绕过去就会出现「文件改了、索引没改」的脏状态。
 */
export { collectionNotebookId, mutateCollectionFile, renameCollectionAtPath } from '../mutations';
export { createUniqueNotebookFile } from '../create-unique-notebook-file';
