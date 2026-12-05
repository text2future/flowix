import { isImageFilePath } from '@features/editor/code-file';
import { parseVideoUrl } from '../video-embed/providers';
import { pasteVideoLink } from '../video-embed/paste';
import type { Editor, JSONContent } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import { mergeFrontmatterYaml } from '@features/document/public/frontmatter-model-api';
import type { ManagedPasteRule, PasteContext, PasteRuleResult } from '@features/editor/extensions/paste-rules/types';
import { createAttachmentUploadFromPaths } from '@features/editor/extensions/attachment-link/upload/storage';
import { runTrackedUpload } from '@features/editor/extensions/attachment-link/upload/pending';
import { handleFileUpload } from '@features/editor/extensions/attachment-link/upload/plugin';
import { filterFilesByMimeTypes } from '@features/editor/extensions/attachment-link/upload/file-source';
import { localLinkReference } from '@/lib/local-link-reference';
import { referenceBasename } from '@features/editor/extensions/note-link/note-reference-title';
import { containsLooseCodeBlock } from '@features/editor/extensions/paste-rules/code-block-detector';
import {
  containsMarkdownTable,
  FENCED_CODE_BLOCK_RE,
  hasLeadingFrontmatter,
  looksLikeMarkdown,
  parseMarkdownForPaste,
} from '@features/editor/extensions/paste-rules/markdown';
import { HTML_TABLE_RE, isStandaloneHtmlTable } from '@features/editor/extensions/paste-rules/html';
import { hasImportableHtml, sanitizeExternalHtml } from '@features/editor/extensions/paste-rules/html-sanitizer';
import {
  htmlTableToTableContent,
  looksLikeTsvTable,
  tsvToTableContent,
} from '@features/editor/extensions/paste-rules/table';

function isSingleAddressHtml(html: string, text: string): boolean {
  if (!html.trim()) return true;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return doc.body.textContent?.trim() === text.trim()
    && !doc.body.querySelector('img,table,pre,code,video,audio,hr');
}

const ASSET_MARKDOWN_LINK_RE = /^\s*!?\[[^\]\n]*\]\((?:asset:\/\/|https?:\/\/asset\.localhost\/)[^)]+\)\s*$/i;

// Rich clipboard sources usually provide a plain-text fallback. Its Markdown-like
// punctuation must not take precedence over the source HTML.
function hasRichHtml({ html }: PasteContext): boolean {
  return html.trim().length > 0 && hasImportableHtml(html);
}

/**
 * Managed paste rules must still produce one user-visible history event.
 * Starting a fresh history group here also prevents a paste from merging
 * into the immediately preceding typing transaction.
 */
function insertPastedContent(content: JSONContent | string, editor: Editor): boolean {
  // Keep the pure rule tests lightweight: production editors always expose
  // Tiptap's chain API, while these tests use a minimal command stub.
  if (typeof editor.chain !== 'function') {
    return editor.commands.insertContent(content);
  }

  return editor
    .chain()
    .command(({ tr }) => {
      closeHistory(tr);
      return true;
    })
    .insertContent(content)
    .run();
}

function insertMarkdownPaste(
  markdown: string,
  editor: Editor,
  options: { normalizeLooseCodeBlocks?: boolean } = {},
): boolean {
  // Markdown headings and fences are literal inside cells, including inside a
  // list item. Keep the source markers instead of parsing then discarding them.
  if ((editor.isActive?.('tableCell') || editor.isActive?.('tableHeader'))
      && /(^|\n)\s*(?:#{1,6}\s|```|~~~)/.test(markdown)) {
    return insertPastedContent({
      type: 'doc',
      content: markdown.replace(/\r\n/g, '\n').split('\n').map(line => ({
        type: 'paragraph',
        ...(line ? { content: [{ type: 'text', text: line }] } : {}),
      })),
    }, editor);
  }
  const parsed = parseMarkdownForPaste(markdown, editor, options);
  if (typeof parsed !== 'string' && parsed.content?.[0]?.type === 'frontmatter') {
    const yaml = String(parsed.content[0].attrs?.yamlContent ?? '');
    try {
      // Validate before changing the document. A malformed header stays literal text.
      mergeFrontmatterYaml('', yaml);
    } catch {
      return insertPastedContent(editor.schema.nodes.codeBlock
        ? { type: 'codeBlock', attrs: { language: 'markdown' }, content: [{ type: 'text', text: markdown }] }
        : { type: 'paragraph', content: [{ type: 'text', text: markdown }] }, editor);
    }
  }
  return mergePastedFrontmatter(parsed, editor)
    || insertPastedContent(parsed, editor);
}

function mergePastedFrontmatter(parsed: JSONContent | string, editor: Editor): boolean {
  if (typeof parsed === 'string') return false;

  const pastedNodes = parsed.content ?? [];
  const pastedFrontmatter = pastedNodes[0];
  if (pastedFrontmatter?.type !== 'frontmatter') return false;

  const currentFrontmatter = editor.state.doc.firstChild;
  const yamlContent = mergeFrontmatterYaml(
    currentFrontmatter?.type.name === 'frontmatter'
      ? String(currentFrontmatter.attrs.yamlContent ?? '')
      : '',
    String(pastedFrontmatter.attrs?.yamlContent ?? ''),
  );
  const rest = pastedNodes.slice(1);
  if (currentFrontmatter?.type.name !== 'frontmatter') {
    const frontmatterType = editor.schema.nodes.frontmatter;
    if (!frontmatterType) return false;
    const chain = editor.chain().command(({ tr }) => {
      closeHistory(tr);
      tr.insert(0, frontmatterType.create({ yamlContent }));
      return true;
    });
    return rest.length ? chain.insertContent({ ...parsed, content: rest }).run() : chain.run();
  }

  const chain = editor
    .chain()
    .command(({ tr }) => {
      closeHistory(tr);
      tr.setNodeMarkup(0, undefined, {
        ...currentFrontmatter.attrs,
        yamlContent,
      });
      return true;
    });

  if (rest.length === 0) return chain.run();

  return chain
    .insertContent({
      ...parsed,
      content: rest,
    })
    .run();
}

export function createManagedPasteRules(options: {
  allowedMimeTypes?: string[];
} = {}): ManagedPasteRule[] {
  const rules: ManagedPasteRule[] = [
    {
      id: 'files',
      kind: 'files',
      priority: 1000,
      match: ({ files }) => filterFilesByMimeTypes(files, options.allowedMimeTypes).length > 0,
      run: ({ view, files, ownerPath, notebookId, repositoryPath, documentPath, externalFileCache }) => {
        const filteredFiles = filterFilesByMimeTypes(files, options.allowedMimeTypes);
        void handleFileUpload(view, filteredFiles, {
          position: view.state.selection.from, ownerPath, notebookId, repositoryPath, documentPath, externalFileCache,
        });
        return 'handled';
      },
    },
    {
      id: 'local-document-link',
      kind: 'local-document-link',
      priority: 900,
      match: ({ text, files, html, editor, linkContext }) => files.length === 0
        && isSingleAddressHtml(html, text) && !editor.isActive('codeBlock') && !editor.isActive('code')
        && !!editor.schema.marks.link && !!linkContext && !!text.trim(),
      run: ({ text, editor, view, linkContext, externalFileCache, documentPath }) => {
        const reference = linkContext && localLinkReference(text, linkContext);
        if (!reference) return 'continue';
        if (isImageFilePath(reference.path) && editor.schema.nodes.image) {
          if (externalFileCache) {
            void runTrackedUpload(view, async (signal) =>
              (await createAttachmentUploadFromPaths([reference.path], {
                externalFileCache: true, documentPath, signal,
              })).assets);
            return 'handled';
          }
          return insertPastedContent({ type: 'image', attrs: { src: reference.href, alt: reference.label } }, editor)
            ? 'handled' : 'continue';
        }
        // 笔记本内的普通文件 (PDF、数据库 `.index.yaml`、表格集合等) 与笔记一样
        // 落成 Wiki 引用 `[[相对路径]]`, 而不是一条普通 Markdown 链接。
        if (reference.wiki && editor.schema.nodes.noteReference) {
          const content: JSONContent = { type: 'noteReference', attrs: {
            notebookId: null, notebookName: '',
            // 与 `[[路径]]` 解析出来的标题保持一致: 存文件名原文, 展示名在渲染时
            // 再按后缀规则推导 (数据库显示文件夹名, 不带 `.index.yaml`)。
            title: referenceBasename(reference.wiki.target),
            originalPath: null, linkStyle: 'wiki', linkTarget: reference.wiki.target,
            heading: reference.wiki.heading, stale: false,
          } };
          return insertPastedContent(content, editor) ? 'handled' : 'continue';
        }
        return insertPastedContent({ type: 'text', text: reference.label,
          marks: [{ type: 'link', attrs: { href: reference.href } }] }, editor) ? 'handled' : 'continue';
      },
    },
    {
      id: 'video-link',
      kind: 'video-link',
      priority: 850,
      match: ({ text, files, editor }) => files.length === 0 && !!editor.schema.nodes.videoEmbed
        && !editor.isActive('codeBlock') && !editor.isActive('code') && !!parseVideoUrl(text),
      run: ({ text, editor }) => pasteVideoLink(editor, text) ? 'handled' : 'continue',
    },
    {
      id: 'markdown-mime',
      kind: 'markdown-mime',
      priority: 805,
      match: ({ markdown }) => markdown.trim().length > 0,
      run: ({ markdown, editor }) => insertMarkdownPaste(markdown, editor, {
        normalizeLooseCodeBlocks: false,
      })
        ? 'handled'
        : 'continue',
    },
    {
      id: 'asset-markdown-link',
      kind: 'asset-link',
      priority: 800,
      match: (ctx) => !hasRichHtml(ctx) && ASSET_MARKDOWN_LINK_RE.test(ctx.text),
      run: ({ text, editor }) => {
        const markdown = text.replace(/\r\n/g, '\n');
        return insertMarkdownPaste(markdown, editor)
          ? 'handled'
          : 'continue';
      },
    },
    {
      id: 'loose-code-block',
      kind: 'loose-code-block',
      priority: 790,
      match: (ctx) => !hasRichHtml(ctx) && containsLooseCodeBlock(ctx.text),
      run: ({ text, editor }) => {
        const markdown = text.replace(/\r\n/g, '\n');
        return insertMarkdownPaste(markdown, editor)
          ? 'handled'
          : 'continue';
      },
    },
    {
      id: 'markdown-table',
      kind: 'markdown-table',
      priority: 770,
      match: (ctx) => !hasRichHtml(ctx) && containsMarkdownTable(ctx.text),
      run: ({ text, editor }) => {
        const markdown = text.replace(/\r\n/g, '\n');
        return insertMarkdownPaste(markdown, editor)
          ? 'handled'
          : 'continue';
      },
    },
    {
      id: 'frontmatter-markdown',
      kind: 'markdown-block',
      priority: 765,
      match: (ctx) => hasLeadingFrontmatter(ctx.text),
      run: ({ text, editor }) => {
        const markdown = text.replace(/\r\n/g, '\n');
        return insertMarkdownPaste(markdown, editor)
          ? 'handled'
          : 'continue';
      },
    },
    {
      id: 'html-table',
      kind: 'html-table',
      priority: 760,
      match: ({ html, editor }) => !!editor.schema.nodes.table && HTML_TABLE_RE.test(html) && isStandaloneHtmlTable(html),
      run: ({ html, editor }) => {
        const content = htmlTableToTableContent(sanitizeExternalHtml(html), editor.schema);
        if (!content) return 'default';
        return insertPastedContent(content, editor) ? 'handled' : 'default';
      },
    },
    {
      id: 'tsv-table',
      kind: 'tsv-table',
      priority: 750,
      match: ({ text, html, types, editor }) => {
        if (!editor.schema.nodes.table) return false;
        if (html.trim().length > 0 && (HTML_TABLE_RE.test(html) || hasImportableHtml(html))) return false;
        return types.includes('text/plain') && looksLikeTsvTable(text);
      },
      run: ({ text, editor }) => {
        const content = tsvToTableContent(text);
        if (!content) return 'continue';
        return insertPastedContent(content, editor)
          ? 'handled'
          : 'continue';
      },
    },
    {
      id: 'markdown-block',
      kind: 'markdown-block',
      priority: 600,
      match: (ctx) => !hasRichHtml(ctx) && !!ctx.text && (FENCED_CODE_BLOCK_RE.test(ctx.text) || looksLikeMarkdown(ctx.text)),
      run: ({ text, editor }) => {
        const markdown = text.replace(/\r\n/g, '\n');
        return insertMarkdownPaste(markdown, editor)
          ? 'handled'
          : 'continue';
      },
    },
  ];

  return rules.sort((a, b) => b.priority - a.priority);
}

/**
 * Run the application-specific part of the paste pipeline against an
 * already-normalized clipboard snapshot. Native ProseMirror paste events are
 * not the only entry point anymore: a memo title can split a paste and route
 * the remaining payload into the body editor.
 */
export function executeManagedPasteRules(
  ctx: PasteContext,
  rules: ManagedPasteRule[] = createManagedPasteRules(),
): PasteRuleResult {
  for (const rule of rules) {
    let result: PasteRuleResult;
    try {
      if (!rule.match(ctx)) continue;
      result = rule.run(ctx);
    } catch (err) {
      console.warn('[paste-rules] rule failed:', {
        ruleId: rule.id,
        kind: rule.kind,
        error: err,
      });
      continue;
    }

    if (result === 'handled' || result === 'default') return result;
  }

  return 'continue';
}
