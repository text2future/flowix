import { decodeDocumentHref } from '@/lib/document-relative-path';
import { displayTitleFromFilename } from '@/lib/utils';
import { stripMdSuffix } from './markdown';
import type { NoteReferenceAttrs } from './note-reference-markdown';

/** 引用里写下的文件名原文, 还没剥任何后缀。 */
export function referenceBasename(target: string | null | undefined): string {
  return decodeDocumentHref(target ?? '').replace(/\\/g, '/').split('/').filter(Boolean).pop() ?? '';
}

/**
 * 引用目标的展示名 ── 先按文件名剥后缀; 整个文件名都是后缀的集合索引
 * (`.index.yaml`) 退回到所在文件夹名, 数据库引用显示 `数据库` 而不是
 * `.index.yaml`。
 *
 * 入参可以是绝对路径、笔记相对路径或 Wiki 目标, 编码与未编码都接受。
 */
export function referenceTitleFromTarget(target: string | null | undefined): string {
  if (!target) return '';
  const segments = decodeDocumentHref(target).replace(/\\/g, '/').split('/').filter(Boolean);
  const basename = segments.pop() ?? '';
  return displayTitleFromFilename(basename) || segments.pop() || basename;
}

/**
 * 标题是作者写的别名 (`[[路径|别名]]`、`[别名](…)`), 而不是解析器把文件名
 * 回填进去的默认值 ── 后者必须跟随目标路径重新推导, 否则新旧后缀口径一变
 * (例如 `.index.yaml` 改成显示文件夹名) 卡片就会顶着作者没写过的名字。
 */
export function hasAuthoredReferenceTitle(attrs: NoteReferenceAttrs): boolean {
  if (attrs.linkStyle !== 'wiki' && attrs.linkStyle !== 'markdown') return false;
  const title = (attrs.title ?? '').trim();
  if (!title) return false;
  const basename = referenceBasename(attrs.linkTarget);
  return Boolean(basename) && title !== basename && title !== displayTitleFromFilename(basename);
}

/** 卡片标题的唯一出口: 正文 NodeView 与导出快照都走这里。 */
export function noteReferenceTitle(attrs: NoteReferenceAttrs): string {
  if (hasAuthoredReferenceTitle(attrs)) return (attrs.title ?? '').trim();
  const source = attrs.relativePath || attrs.originalPath
    || (attrs.linkStyle === 'wiki' || attrs.linkStyle === 'markdown' ? attrs.linkTarget : null);
  return referenceTitleFromTarget(source) || stripMdSuffix(attrs.title || '');
}
