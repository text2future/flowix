import { documentFileHref, documentRelativeHref, encodeAbsoluteDocumentPath, resolveDocumentRelativeHref, wikiDocumentHref } from './document-relative-path';
import { canonicalPath, notebookForPath } from './path';
import { formatDocumentPathReference } from './document-resource-context';
import { resolveWikiDocumentHref, wikiReferenceSpans } from './wiki-reference';
import { movedPath, type PathMove } from './markdown-path-move';

export interface MarkdownPathLink { href: string; label: string; image: boolean; wiki?: boolean }

interface MarkdownNode {
  type: string;
  url?: string;
  children?: MarkdownNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

/**
 * Let the Markdown parser decide which spans are links. Only replace their
 * source slices, preserving code, HTML, whitespace, titles and line endings.
 */
export async function mapMarkdownLinks(content: string, map: (link: MarkdownPathLink) => MarkdownPathLink): Promise<string> {
  const { fromMarkdown } = await import('mdast-util-from-markdown');
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const blocked: Array<{ start: number; end: number }> = [];
  const frontmatter = /^\uFEFF?(?:[ \t]*\r?\n)*---\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)(?:\r?\n|$)/.exec(content);
  if (frontmatter) blocked.push({ start: 0, end: frontmatter[0].length });
  const visit = (node: MarkdownNode) => {
    if (['code', 'inlineCode', 'html', 'link', 'image', 'definition'].includes(node.type)) {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start !== undefined && end !== undefined) blocked.push({ start, end });
    }
    if ((node.type === 'link' || node.type === 'image') && node.url) {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start === undefined || end === undefined) return;
      const raw = content.slice(start, end);
      const image = node.type === 'image';
      const labelStart = image ? 2 : 1;
      if (!raw.startsWith(image ? '![' : '[')) return; // Autolinks have no label slice.
      const lastChild = node.children?.[node.children.length - 1]?.position?.end.offset;
      const minimum = lastChild === undefined ? labelStart : lastChild - start;
      // The AST URL is decoded. If its literal spelling cannot be located
      // unambiguously, leave that authored syntax untouched rather than guessing.
      let urlStart = raw.lastIndexOf(node.url);
      while (urlStart >= minimum) {
        const labelEnd = raw.lastIndexOf(']', urlStart);
        if (labelEnd >= minimum && /^\(\s*<?$/.test(raw.slice(labelEnd + 1, urlStart))) {
          const link = { href: node.url, label: raw.slice(labelStart, labelEnd), image };
          const updated = map(link);
          if (updated.href !== link.href) {
            edits.push({ start: start + urlStart, end: start + urlStart + node.url.length, text: updated.href });
          }
          if (updated.label !== link.label) {
            edits.push({ start: start + labelStart, end: start + labelEnd, text: updated.label });
          } else node.children?.forEach(visit);
          return;
        }
        urlStart = raw.lastIndexOf(node.url, urlStart - 1);
      }
      return;
    }
    node.children?.forEach(visit);
  };
  visit(fromMarkdown(content));
  for (const { start, token } of wikiReferenceSpans(content, blocked)) {
    const updated = map({ href: token.href, label: token.title, image: content[start - 1] === '!', wiki: true });
    if (updated.wiki === false) {
      const label = updated.label.replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
      edits.push({ start, end: start + token.raw.length, text: `[${label}](${updated.href})` });
    } else if (updated.href !== token.href) {
      edits.push({ start: start + 2, end: start + 2 + token.href.length, text: updated.href });
    }
  }
  let result = content;
  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
  }
  return result;
}

/** Maintain relative and file-URL destinations for source and target moves. */
export async function rewriteDocumentPathLinks(content: string, sourceBefore: string, sourceAfter: string, moves: readonly PathMove[], roots: readonly { id: string; path: string }[] = []): Promise<string> {
  return mapMarkdownLinks(content, link => {
    const href = link.wiki && /^[\\/]{2}/.test(link.href) ? `file:${canonicalPath(link.href)}` : link.href;
    const absolute = /^(?:file:|\/|[a-z]:[\\/])/i.test(href);
    if (!absolute && !link.wiki && !/^\.{1,2}[\\/]/.test(href)) return link;
    const target = link.wiki ? resolveWikiDocumentHref(href, sourceBefore) : resolveDocumentRelativeHref(href, sourceBefore);
    if (!target) return link;
    const path = moves.reduce((value, move) => movedPath(value, move), target.path);
    if (path === target.path && (absolute || sourceBefore === sourceAfter)) return link;
    const destination = { ...target, path };
    if (link.wiki) {
      const href = formatDocumentPathReference(destination, sourceAfter, roots);
      const owner = notebookForPath(sourceAfter, roots);
      const targetOwner = notebookForPath(path, roots);
      const sameNotebook = roots.length ? owner && targetOwner?.id === owner.id : /^\.{1,2}\//.test(href);
      // 同笔记本内的文件都保留 `[[…]]` (PDF、数据库等不是笔记也照样引用);
      // 只有文件夹目标没有可寻址的 Wiki 写法, 退回 Markdown 链接。
      return { ...link, wiki: Boolean(sameNotebook && !destination.isDirectory),
        href: sameNotebook ? wikiDocumentHref(href) : href };
    }
    let updated: string;
    if (!absolute) {
      updated = documentRelativeHref(destination, sourceAfter) ?? documentFileHref(destination);
    } else if (/^file:/i.test(href)) {
      updated = documentFileHref(destination);
    } else {
      updated = encodeAbsoluteDocumentPath(path) + (target.search ?? '')
        + (target.anchor ? `#${encodeURIComponent(target.anchor)}` : '');
    }
    return { ...link, href: updated };
  });
}
