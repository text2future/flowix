// 探针页的样式表图：从 index.css 出发按 @import 递归展开。
//
// 为什么不再手写文件清单：冒烟探针以前手写
// ['editor.css', 'editor-table-presentation.css', ...]，谁在 index.css 里新增
// 一层 token/布局样式，探针就静默少加载一层，断言开始对一个不存在的样式
// 环境做判断 —— 这正是 editor-tables 长期 7 项失败的成因（editor-tokens.css
// 没有进清单，--editor-* 全部解析失败）。手写清单是不可维护的，改成读真源。
//
// @import 的级联顺序就是文档顺序，深度优先前序遍历即可保持语义一致。
// 裸说明符（如 "shadcn/tailwind.css"）来自 node_modules 且依赖 postcss，
// 探针无法内联，跳过 —— 探针本来也不跑 preflight。

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyEditorScope, isScopedSheet } from '../editor-css-scope.mjs';

const IMPORT_RE = /@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g;

/**
 * @param {string} entry 绝对路径的入口样式表
 * @returns {Promise<string[]>} 按级联顺序排列的绝对路径列表（已去重）
 */
export async function resolveStyleGraph(entry) {
  const ordered = [];
  const seen = new Set();

  const walk = async (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    if (!existsSync(file)) {
      throw new Error(`样式图引用了不存在的文件: ${file}`);
    }
    ordered.push(file);
    const css = await readFile(file, 'utf8');
    for (const match of css.matchAll(IMPORT_RE)) {
      const specifier = match[1];
      if (!specifier.startsWith('.')) continue;
      await walk(resolve(dirname(file), specifier));
    }
  };

  await walk(entry);
  return ordered;
}

/** 读取并拼接整张样式图，返回可直接注入探针页的 CSS 文本。 */
export async function readStyleGraph(entry) {
  const files = await resolveStyleGraph(entry);
  // 与构建期同一条管线：源码里的编辑器规则不带 Agent 边界守卫，构建时才加。
  // 探针跳过这一步就会对一个产品里不存在的级联做断言。
  const parts = await Promise.all(files.map(async (file) => {
    const css = await readFile(file, 'utf8');
    return isScopedSheet(file) ? applyEditorScope(css) : css;
  }));
  return { files, css: parts.join('\n') };
}

export const STYLES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../../app/flowix-web/styles');
