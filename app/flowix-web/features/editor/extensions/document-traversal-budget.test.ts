// 每键的全文档遍历预算。
//
// 背景：编辑器里曾有三处插件在**每个 docChanged 事务**上无条件 `doc.descendants`
// 扫全篇——受保护注释的 filterTransaction、旧版 fileAttachment 的迁移、
// 表格单元格内列表块的规范化——再加两处本来就有的顶层遍历，200KB 文档每键要
// 走 5 遍全文（约 4~5ms）。这些节点在正常编辑里根本不会凭空出现，唯一的入口是
// 「整篇替换 / 粘贴」，所以判定条件可以只看本事务插入的内容。
//
// 这个测试断言的是**访问节点数**（确定性，不受机器快慢影响），不是耗时：
// 一次按键的遍历量不应随文档大小成倍放大。阈值留了余量（无表格 2x、有表格 3x），
// 但足以拦住「又往事务里塞了一次全文档扫描」这类回退。

import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { Node as PMNode } from '@tiptap/pm/model';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { FileAttachment } from './attachment-link/nodes/view-file';
import { ProtectedComment } from './protected-comment/protected-comment';
import { createTablePlugin } from './table/table-plugin';

const originalDescendants = PMNode.prototype.descendants;
let visitedNodes = 0;

beforeAll(() => {
  (PMNode.prototype as unknown as { descendants: unknown }).descendants = function patched(
    this: PMNode,
    visit: (node: PMNode, pos: number, parent: PMNode | null) => boolean | void,
  ) {
    return originalDescendants.call(this, (node, pos, parent) => {
      visitedNodes += 1;
      return visit(node, pos, parent);
    });
  };
});

afterAll(() => {
  (PMNode.prototype as unknown as { descendants: unknown }).descendants = originalDescendants;
});

const SENTENCE = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.';

function buildMarkdown(bytes: number, withTable: boolean): string {
  const blocks: string[] = [];
  let length = 0;
  let index = 0;
  while (length < bytes) {
    const table = withTable && index % 8 === 0 ? '\n\n| a | b |\n| --- | --- |\n| 1 | 2 |' : '';
    const block = `${index % 5 === 0 ? `## Heading ${index}\n\n` : ''}${SENTENCE}${table}`;
    blocks.push(block);
    length += block.length + 2;
    index += 1;
  }
  return blocks.join('\n\n');
}

function countNodes(doc: PMNode): number {
  let total = 0;
  doc.descendants(() => { total += 1; });
  return total;
}

/** 一次「在文档中间插入一个字符」的按键，返回遍历量与文档规模。 */
function measureKeystroke(markdown: string) {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [StarterKit, Markdown, ProtectedComment, FileAttachment, createTablePlugin()],
    content: markdown,
    contentType: 'markdown',
  });
  try {
    const nodeCount = countNodes(editor.state.doc);
    visitedNodes = 0;
    editor.view.dispatch(editor.state.tr.insertText('x', Math.floor(editor.state.doc.content.size / 2)));
    return { visitedNodes, nodeCount, docSize: editor.state.doc.content.size };
  } finally {
    editor.destroy();
    element.remove();
  }
}

it('does not rescan the whole document on every keystroke (plain text)', () => {
  const measured = measureKeystroke(buildMarkdown(200_000, false));
  expect(measured.docSize).toBeGreaterThan(150_000);
  // 回退前实测约 5 倍（5 次全文档遍历）；现在只有 1 倍。
  expect(measured.visitedNodes).toBeLessThanOrEqual(measured.nodeCount * 2);
});

it('does not rescan the whole document on every keystroke (with tables)', () => {
  const measured = measureKeystroke(buildMarkdown(200_000, true));
  expect(measured.docSize).toBeGreaterThan(150_000);
  // 表格宽度/单元格规范化只需要处理变更落到的表，回退前实测约 4.6 倍。
  expect(measured.visitedNodes).toBeLessThanOrEqual(measured.nodeCount * 3);
});
