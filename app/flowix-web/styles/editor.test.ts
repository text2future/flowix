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

it('never gives a ProseMirror separator image a decorative box', () => {
  document.body.innerHTML = `
    <div class="markdown-editor">
      <div class="tiptap ProseMirror">
        <p><img id="photo" alt=""></p>
        <p id="card-line">
          <img class="ProseMirror-separator" alt="">
          <span class="editor-note-reference" contenteditable="false">欢迎文档</span>
          <img class="ProseMirror-separator" alt=""><br class="ProseMirror-trailingBreak">
        </p>
      </div>
    </div>
  `;
  const boxyDeclarations = (element: Element) => {
    const hits: string[] = [];
    parse(editorCss).walkRules((rule) => {
      for (const selector of rule.selectors) {
        // jsdom 的选择器引擎对伪元素/部分伪类会直接抛错, 它们本来也打不到 <img> 上。
        let matched = false;
        try {
          matched = !selector.includes('::') && element.matches(selector);
        } catch {
          matched = false;
        }
        if (!matched) continue;
        rule.walkDecls(/^(border|border-\w+|padding|padding-[\w-]+|border-radius)$/, (declaration) => {
          if (!/^0(px|rem|em)?$/i.test(declaration.value.trim())) {
            hits.push(`${selector} { ${declaration.prop}: ${declaration.value} }`);
          }
        });
      }
    });
    return hits;
  };

  // 文档图片的装饰盒（1px 边框 + 1rem 下内边距）仍然生效。
  expect(boxyDeclarations(document.getElementById('photo')!)).not.toEqual([]);
  // 占位图是 ProseMirror 在行内 atom 前后插入的 0×0 hack <img>，一旦套上同一个
  // 装饰盒就变成 2px×18px 的浅灰胶囊，看起来像卡片上下各悬着一条竖线。
  const separators = [...document.querySelectorAll('img.ProseMirror-separator')];
  expect(separators).toHaveLength(2);
  for (const separator of separators) expect(boxyDeclarations(separator)).toEqual([]);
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
