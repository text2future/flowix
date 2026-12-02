import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'postcss';
import { afterEach, expect, it } from 'vitest';
import { applyEditorScope, stripGuard } from '../../../scripts/editor-css-scope.mjs';

// 源码里的编辑器规则不带 Agent 边界守卫（由构建期统一施加），
// 所以这里必须先跑同一条变换，否则断言的是产品里不存在的样式表。
const editorCss = applyEditorScope(readFileSync(resolve('app/flowix-web/styles/editor.css'), 'utf8'));

afterEach(() => {
  document.body.replaceChildren();
});

it('indents document paragraphs without affecting headings, nested blocks, or conversations', () => {
  document.body.innerHTML = `
    <div class="markdown-editor">
      <div class="editor-document-body">
        <div class="tiptap ProseMirror">
          <h1 id="heading">标题</h1>
          <p id="body">正文第一行<br>正文第二行</p>
          <ul><li><p id="list">列表</p></li></ul>
          <ul data-type="taskList"><li><p id="task">任务</p></li></ul>
          <blockquote><p id="quote">引用</p></blockquote>
          <pre id="code"><code>代码</code></pre>
          <table><tbody><tr><td><p id="table">表格</p></td></tr></tbody></table>
          <section class="agent-conversation-surface">
            <div class="agent-conversation__message"><p id="message">消息</p></div>
            <div class="tiptap ProseMirror agent-composer__input-content"><p id="composer">输入</p></div>
          </section>
        </div>
      </div>
    </div>
    <div class="tiptap"><p id="other-editor">其他编辑器</p></div>
    <div class="markdown-preview"><p id="preview">Markdown 预览</p></div>
  `;
  const indentationSelectors: string[] = [];
  parse(editorCss).walkRules((rule) => {
    rule.walkDecls('text-indent', (declaration) => {
      if (declaration.value.includes('--editor-first-line-indent')) indentationSelectors.push(rule.selector);
    });
  });
  expect(indentationSelectors.length).toBeGreaterThan(0);

  const indentedNodes = [...document.body.querySelectorAll('[id]')]
    .filter((node) => indentationSelectors.some((selector) => node.matches(selector)));

  expect(indentedNodes.map((node) => node.id)).toEqual(['body']);
});

it('build-time guarding is what keeps editor typography out of a nested conversation', () => {
  document.body.innerHTML = `
    <div class="markdown-editor">
      <div class="tiptap ProseMirror">
        <h1 id="doc-heading">文档标题</h1>
        <section class="agent-conversation-surface">
          <div class="agent-conversation__message"><h1 id="message-heading">消息标题</h1></div>
        </section>
      </div>
    </div>
  `;
  const headingSelectors: string[] = [];
  parse(editorCss).walkRules((rule) => {
    if (/\bh1\b/.test(rule.selector)) headingSelectors.push(rule.selector);
  });
  expect(headingSelectors.length).toBeGreaterThan(0);

  const docHeading = document.getElementById('doc-heading')!;
  const messageHeading = document.getElementById('message-heading')!;
  expect(headingSelectors.some((selector) => docHeading.matches(selector))).toBe(true);
  // 源码里没有守卫，这一条排除完全是构建期变换加上的。
  expect(headingSelectors.some((selector) => messageHeading.matches(selector))).toBe(false);
  // 摘掉 Agent 参数（保留 `.table-reference-node` 等其它排除项）后必然会命中，
  // 所以上一条不是「选择器本来就不匹配」，而是守卫在起作用。
  const unguarded = headingSelectors.map(stripGuard);
  expect(unguarded.some((selector) => messageHeading.matches(selector))).toBe(true);
});

it('uses ProseMirror list spacing marks instead of relational list selectors', () => {
  const listSpacingRules: Array<{ selector: string; paddingBottom: string | undefined }> = [];
  parse(editorCss).walkRules((rule) => {
    if (!rule.selector.includes('[data-editor-list-tail-gap="true"]')) return;
    let paddingBottom: string | undefined;
    rule.walkDecls('padding-bottom', declaration => { paddingBottom = declaration.value; });
    listSpacingRules.push({
      selector: rule.selector,
      paddingBottom,
    });
  });

  expect(listSpacingRules).toEqual([expect.objectContaining({ paddingBottom: '0' })]);
  expect(editorCss).not.toMatch(/:is\(ul, ol\):has\(\+ :is\(ul, ol\)\)/);
});
