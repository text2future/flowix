import { describe, expect, it, vi } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import Frontmatter from '@features/editor/extensions/frontmatter/frontmatter';

const attachmentUploadMock = vi.hoisted(() => ({
  handleFileUpload: vi.fn(),
}));

vi.mock('@features/editor/extensions/attachment-link/upload/plugin', () => ({
  handleFileUpload: attachmentUploadMock.handleFileUpload,
}));

vi.mock('@features/editor/extensions/note-link', () => ({
  tryMatchPhysicalMemoPath: () => null,
}));

import { readClipboardSnapshot } from '@features/editor/extensions/paste-rules/clipboard';
import {
  containsLooseCodeBlock,
  detectLooseCodeBlocks,
  normalizeLooseCodeBlocks,
} from '@features/editor/extensions/paste-rules/code-block-detector';
import { isStandaloneHtmlTable } from '@features/editor/extensions/paste-rules/html';
import { hasImportableHtml, isInternalEditorHtml, sanitizeExternalHtml } from '@features/editor/extensions/paste-rules/html-sanitizer';
import {
  containsMarkdownTable,
  hasLeadingFrontmatter,
  looksLikeMarkdown,
} from '@features/editor/extensions/paste-rules/markdown';
import {
  htmlTableToTableContent,
  looksLikeTsvTable,
  tsvToTableContent,
} from '@features/editor/extensions/paste-rules/table';
import { mergeFrontmatterYaml, parseVisibleFrontmatter } from '@features/document/properties/frontmatter-model';
import { createManagedPasteRules, executeManagedPasteRules } from '@features/editor/extensions/paste-rules/rules';

function cellText(table: JSONContent | null, row: number, cell: number): string {
  return table?.content?.[row]?.content?.[cell]?.content?.[0]?.content?.[0]?.text ?? '';
}

describe('paste rule helpers', () => {
  it('forwards the owning memo to file uploads', () => {
    const rule = createManagedPasteRules().find(item => item.id === 'files');
    if (!rule) throw new Error('files paste rule is missing');

    const view = { state: { selection: { from: 7 } } };
    const files = [{ name: 'paste.png', type: 'image/png' }] as unknown as File[];
    attachmentUploadMock.handleFileUpload.mockClear();

    expect(rule.run({
      view,
      files,
      ownerPath: 'memo-a',
    } as unknown as Parameters<typeof rule.run>[0])).toBe('handled');
    expect(attachmentUploadMock.handleFileUpload).toHaveBeenCalledWith(
      view,
      files,
      expect.objectContaining({ position: 7, ownerPath: 'memo-a' }),
    );
  });

  it('normalizes text/uri-list by ignoring comments', () => {
    const data = {
      types: ['text/uri-list'],
      files: [],
      getData(type: string) {
        if (type === 'text/uri-list') return '# copied link\r\nhttps://example.com/page\r\n';
        return '';
      },
    } as unknown as DataTransfer;

    expect(readClipboardSnapshot(data).text).toBe('https://example.com/page');
  });

  it('reads explicit Markdown MIME data and keeps it as the preferred payload', () => {
    const data = {
      types: ['text/markdown', 'text/plain', 'text/html'],
      files: [],
      getData(type: string) {
        if (type === 'text/markdown') return '## Markdown heading\n\n**body**';
        if (type === 'text/plain') return 'Markdown heading\n\nbody';
        if (type === 'text/html') return '<h2>Markdown heading</h2><p><strong>body</strong></p>';
        return '';
      },
    } as unknown as DataTransfer;

    expect(readClipboardSnapshot(data)).toMatchObject({
      markdown: '## Markdown heading\n\n**body**',
      text: 'Markdown heading\n\nbody',
      sourceMime: 'text/markdown',
    });
  });

  it('detects Markdown syntax that previously bypassed the block heuristic', () => {
    expect(looksLikeMarkdown('Setext heading\n===')).toBe(true);
    expect(looksLikeMarkdown('    indented code')).toBe(true);
    expect(looksLikeMarkdown('**strong**')).toBe(true);
    expect(looksLikeMarkdown('* * *')).toBe(true);
  });

  it('treats underscore emphasis as literal text, not Markdown', () => {
    expect(looksLikeMarkdown('__strong__')).toBe(false);
    expect(looksLikeMarkdown('__pycache__')).toBe(false);
    expect(looksLikeMarkdown('src/__pycache__/module.py')).toBe(false);
    expect(looksLikeMarkdown('__init__.py')).toBe(false);
  });

  it('detects and converts TSV tables without forcing a header row', () => {
    const tsv = 'A\tB\n1\t2';

    expect(looksLikeTsvTable(tsv)).toBe(true);

    const table = tsvToTableContent(tsv);
    expect(table?.type).toBe('table');
    expect(table?.content?.[0].content?.[0].type).toBe('tableCell');
    expect(cellText(table, 1, 1)).toBe('2');
  });

  it('converts HTML tables and preserves an explicit header row', () => {
    const html = '<table><thead><tr><th>Name</th><th>Count</th></tr></thead><tbody><tr><td>Alpha</td><td>3</td></tr></tbody></table>';

    const table = htmlTableToTableContent(html);
    expect(table?.type).toBe('table');
    expect(table?.content?.[0].content?.[0].type).toBe('tableHeader');
    expect(cellText(table, 0, 0)).toBe('Name');
    expect(cellText(table, 1, 1)).toBe('3');
  });

  it('preserves supported inline formatting in standalone HTML table cells', () => {
    const table = htmlTableToTableContent('<table><tr><td><strong>Bold</strong> <a href="https://example.com">link</a></td></tr></table>');
    const content = table?.content?.[0]?.content?.[0]?.content?.[0]?.content;
    expect(content?.[0]).toMatchObject({ text: 'Bold', marks: [{ type: 'bold' }] });
    expect(content?.[2]).toMatchObject({ text: 'link', marks: [{ type: 'link', attrs: { href: 'https://example.com' } }] });
  });

  it('keeps separate paragraphs inside HTML table cells', () => {
    const table = htmlTableToTableContent('<table><tr><td><p>First</p><p>Second</p></td></tr></table>');
    const paragraphs = table?.content?.[0]?.content?.[0]?.content;
    expect(paragraphs?.map(paragraph => paragraph.content?.[0]?.text)).toEqual(['First', 'Second']);
  });

  it('uses plain text when HTML has no importable content after cleaning', () => {
    expect(hasImportableHtml('<script>ignored()</script>')).toBe(false);
    expect(hasImportableHtml('<p><strong>Rich</strong></p>')).toBe(true);
    const rule = createManagedPasteRules().find(item => item.id === 'markdown-block');
    expect(rule?.match({ text: '# Heading', html: '<script>ignored()</script>' } as never)).toBe(true);
  });

  it('lets rich HTML take precedence over Markdown-looking plain-text fallbacks', () => {
    const rules = createManagedPasteRules();
    const ctx = { text: '# Heading\n\n**bold**', html: '<h1>Heading</h1><p><strong>bold</strong></p>' };
    expect(rules.find(rule => rule.id === 'markdown-block')?.match(ctx as never)).toBe(false);
    expect(rules.find(rule => rule.id === 'markdown-table')?.match({ ...ctx, text: '| A | B |\n|---|---|' } as never)).toBe(false);
    expect(rules.find(rule => rule.id === 'markdown-block')?.match({ ...ctx, html: '' } as never)).toBe(true);
    expect(rules.find(rule => rule.id === 'markdown-mime')?.match({ ...ctx, markdown: '# Heading' } as never)).toBe(true);
  });

  it('detects markdown tables embedded in a larger markdown paste', () => {
    const markdown = [
      'Intro paragraph',
      '',
      '| Service | MCP support | Notes |',
      '|------|-------------|------|',
      '| Google Drive | Official | Drive MCP |',
      '',
      '- follow up',
    ].join('\n');

    expect(containsMarkdownTable(markdown)).toBe(true);
  });

  it('detects pasted markdown with YAML frontmatter', () => {
    const markdown = [
      '',
      '  ',
      '---',
      'title: Paste target',
      'tags:',
      '  - inbox',
      '---',
      'Plain body without markdown markers.',
    ].join('\n');

    expect(hasLeadingFrontmatter(markdown)).toBe(true);
  });

  it('prefers a complete YAML header in plain text even when the clipboard also has HTML', () => {
    const rule = createManagedPasteRules().find(item => item.id === 'frontmatter-markdown');
    expect(rule?.match({
      text: '---\nstatus: todo\n---\nBody',
      html: '<p>---<br>status: todo<br>---<br>Body</p>',
    } as never)).toBe(true);
  });

  it('creates document frontmatter when pasted into a document without one', () => {
    const editor = new Editor({
      extensions: [StarterKit, Markdown, Frontmatter],
      content: 'Existing body',
      contentType: 'markdown',
    });
    editor.commands.setTextSelection(4);
    const markdown = '---\nstatus: todo\nflowix_key: foreign\n---\n# Pasted body';
    const result = executeManagedPasteRules({
      editor,
      view: editor.view,
      event: new Event('paste') as ClipboardEvent,
      types: ['text/markdown'],
      markdown,
      text: markdown,
      html: '',
      uriList: [],
      files: [],
      sourceMime: 'text/markdown',
    });
    expect(result).toBe('handled');
    expect(editor.state.doc.firstChild?.type.name).toBe('frontmatter');
    expect(editor.state.doc.firstChild?.attrs.yamlContent).toContain('status: todo');
    expect(editor.state.doc.firstChild?.attrs.yamlContent).not.toContain('foreign');
    expect(editor.getMarkdown()).toContain('Pasted body');
    editor.destroy();
  });

  it('keeps malformed YAML as visible text instead of changing document properties', () => {
    const editor = new Editor({
      extensions: [StarterKit, Markdown, Frontmatter],
      content: '---\nstatus: existing\n---\nBody',
      contentType: 'markdown',
    });
    const markdown = '---\nstatus: [broken\n---\nPasted';
    const result = executeManagedPasteRules({
      editor,
      view: editor.view,
      event: new Event('paste') as ClipboardEvent,
      types: ['text/markdown'],
      markdown,
      text: markdown,
      html: '',
      uriList: [],
      files: [],
      sourceMime: 'text/markdown',
    });
    expect(result).toBe('handled');
    expect(editor.state.doc.firstChild?.attrs.yamlContent).toBe('status: existing');
    expect(editor.state.doc.textContent).toContain('status: [broken');
    editor.destroy();
  });

  it('merges pasted frontmatter into the existing document frontmatter', () => {
    const merged = mergeFrontmatterYaml(
      ['flowix_key: sg8qgwdq', 'title: Existing'].join('\n'),
      ['name: guizang-ppt-skill', 'description: deck generator', 'flowix_key: pasted1'].join('\n'),
    );

    expect(merged).toContain('flowix_key: sg8qgwdq');
    expect(merged).toContain('title: Existing');
    expect(merged).toContain('name: guizang-ppt-skill');
    expect(merged).toContain('description: deck generator');
    expect(merged).not.toContain('flowix_key: pasted1');
    expect(parseVisibleFrontmatter(merged).userData).toMatchObject({
      title: 'Existing',
      name: 'guizang-ppt-skill',
      description: 'deck generator',
    });
  });

  it('normalizes loose AI-style language blocks into fenced code blocks', () => {
    const markdown = [
      'Reference implementation: Claude Desktop integration',
      '',
      'json',
      '// Configure in Claude settings',
      '{',
      '  "serverUrl": "https://drivemcp.googleapis.com/mcp/v1",',
      '  "oauth": {',
      '    "clientId": "client-id"',
      '  }',
      '}',
      'Your product should follow this pattern:',
    ].join('\n');

    expect(containsLooseCodeBlock(markdown)).toBe(true);
    expect(detectLooseCodeBlocks(markdown)[0]).toMatchObject({
      startLine: 2,
      endLine: 9,
      language: 'json',
    });
    expect(normalizeLooseCodeBlocks(markdown)).toContain([
      '```json',
      '// Configure in Claude settings',
      '{',
      '  "serverUrl": "https://drivemcp.googleapis.com/mcp/v1",',
      '  "oauth": {',
      '    "clientId": "client-id"',
      '  }',
      '}',
      '```',
    ].join('\n'));
  });

  it('does not rewrite loose language lines inside fenced code blocks', () => {
    const markdown = [
      '```text',
      'json',
      '{',
      '  "nested": true',
      '}',
      '```',
    ].join('\n');

    expect(containsLooseCodeBlock(markdown)).toBe(false);
    expect(normalizeLooseCodeBlocks(markdown)).toBe(markdown);
  });

  it('keeps blank lines inside loose code blocks without swallowing following prose', () => {
    const markdown = [
      'javascript',
      'function configure() {',
      '  const clientId = "client-id";',
      '',
      '  return { clientId };',
      '}',
      '',
      'This is regular prose after the code.',
    ].join('\n');

    expect(normalizeLooseCodeBlocks(markdown)).toBe([
      '```javascript',
      'function configure() {',
      '  const clientId = "client-id";',
      '',
      '  return { clientId };',
      '}',
      '```',
      '',
      'This is regular prose after the code.',
    ].join('\n'));
  });

  it('keeps shell comments and commands in the same loose code block', () => {
    const markdown = [
      'MCP Inspector',
      '',
      'bash',
      '# Install Inspector',
      'npm install -g @modelcontextprotocol/inspector',
      '',
      '# Start',
      'npx @modelcontextprotocol/inspector',
      'Open http://localhost:3001 in the browser.',
    ].join('\n');

    expect(normalizeLooseCodeBlocks(markdown)).toContain([
      '```bash',
      '# Install Inspector',
      'npm install -g @modelcontextprotocol/inspector',
      '',
      '# Start',
      'npx @modelcontextprotocol/inspector',
      '```',
    ].join('\n'));
  });

  it('normalizes loose text diagrams without swallowing following prose', () => {
    const markdown = [
      'Architecture flow',
      'text',
      'User settings UI',
      '    ↓',
      'MCP Client Service',
      '    ├─ Create transport',
      '    └─ Initialize client',
      '    ↓',
      'AI calls tools',
      'Key implementation points',
      'Responsibility',
      'Product action',
    ].join('\n');

    expect(detectLooseCodeBlocks(markdown)[0]).toMatchObject({
      startLine: 1,
      endLine: 8,
      language: 'text',
    });
    expect(normalizeLooseCodeBlocks(markdown)).toBe([
      'Architecture flow',
      '```text',
      'User settings UI',
      '    ↓',
      'MCP Client Service',
      '    ├─ Create transport',
      '    └─ Initialize client',
      '    ↓',
      'AI calls tools',
      '```',
      'Key implementation points',
      'Responsibility',
      'Product action',
    ].join('\n'));
  });

  it('keeps semantic formatting but drops webpage presentation styles', () => {
    const sanitized = sanitizeExternalHtml(
      '<p style="text-align: start; margin: 0"><span style="font-weight: 700; color: red">Bold</span><span style="font-style: italic"> italic</span></p>',
    );

    expect(sanitized).toBe('<p><strong>Bold</strong><em> italic</em></p>');

    expect(sanitizeExternalHtml('<span style="font-weight: 700; font-style: italic">Both</span>'))
      .toBe('<strong><em>Both</em></strong>');
  });

  it('unwraps browser presentation spans that have no Markdown semantics', () => {
    expect(sanitizeExternalHtml(
      '<span style="font-family: Arial; color: rgb(20, 30, 40); font-size: 14px">Web text</span>',
    )).toBe('Web text');
    expect(sanitizeExternalHtml('<p>Before <span class="copied">inside</span> after</p>'))
      .toBe('<p>Before inside after</p>');
  });

  it('preserves the minimal attributes needed for supported task lists', () => {
    expect(sanitizeExternalHtml(
      '<ul data-type="taskList" class="copied"><li data-type="taskItem" data-checked="true" style="margin:0">Done</li></ul>',
    )).toBe('<ul data-type="taskList"><li data-type="taskItem" data-checked="true">Done</li></ul>');
  });

  it('removes unsafe content and unwraps unknown containers', () => {
    const sanitized = sanitizeExternalHtml('<custom-box><script>alert(1)</script><strong>Text</strong></custom-box>');

    expect(sanitized).toBe('<strong>Text</strong>');
  });

  it('does not sanitize ProseMirror internal clipboard HTML', () => {
    expect(isInternalEditorHtml('<div data-pm-slice="1 1 []">text</div>')).toBe(true);
    expect(isInternalEditorHtml('<p><strong>external</strong></p>')).toBe(false);
  });

  it('only treats table-only HTML as a standalone HTML table paste', () => {
    expect(isStandaloneHtmlTable('<table><tr><td>A</td></tr></table>')).toBe(true);
    expect(isStandaloneHtmlTable('<h3>Title</h3><table><tr><td>A</td></tr></table>')).toBe(false);
  });

  it('keeps paste rules in deterministic priority order', () => {
    expect(createManagedPasteRules().map(rule => rule.id)).toEqual([
      'files',
      'local-document-link',
      'video-link',
      'markdown-mime',
      'asset-markdown-link',
      'loose-code-block',
      'markdown-table',
      'frontmatter-markdown',
      'html-table',
      'tsv-table',
      'markdown-block',
    ]);
  });
});
