#!/usr/bin/env node
// 编辑器样式的 Agent 边界守卫：源码里一个都不许手写，全部由构建期施加。
//
// 以前这条边界靠人工在 10 个样式表里抄 465 处
// `:where(:not(.agent-conversation-surface, .agent-conversation-surface *))`。
// 抄漏了没有编译期后果 —— check-agent-style-boundaries.mjs 抓到过 2 条漏抄，
// 但它自己没接进 CI，于是长期红着，等于不存在。
//
// 现在这条脚本守三件事：
//   1. 源码里不得再出现手写守卫（否则又会各自漂移）；
//   2. 变换自身正确：边界用例逐条比对预期，且变换幂等；
//   3. 没有样式表逃出作用域：任何带编辑器根类名的 .css 都必须被变换覆盖。
//
// 规则的来源与「为什么不用 @scope」见 scripts/editor-css-scope.mjs 顶部。

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import {
  AGENT_SURFACE,
  applyEditorScope,
  guardSelector,
  isEditorOwnedSelector,
  isScopedSheet,
  stripGuard,
} from './editor-css-scope.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const STYLES = join(root, 'app/flowix-web/styles');
const GUARDED = `:where(:not(${AGENT_SURFACE}, ${AGENT_SURFACE} *))`;

// 只作用于打印媒体、历史上从未进入守卫体系。新增豁免必须写清理由。
const EXEMPT_SHEETS = new Map([
  ['pdf-print.css', '仅打印媒体；打印时不会出现 Agent 会话表面'],
]);

const errors = [];

// ---------------------------------------------------------------- 1. 变换自测
// 这些形态覆盖了真实样式表里的全部写法。改变换必须先让这一节过。
const CASES = [
  ['.markdown-editor .foo', `.markdown-editor .foo${GUARDED}`],
  ['.markdown-editor a:hover', `.markdown-editor a${GUARDED}:hover`],
  ['.markdown-editor p:empty::before', `.markdown-editor p${GUARDED}:empty::before`],
  // 同一个 `:not()` 里已有别的排除项：并进去，绝不再套一层（会抬特异性）。
  [
    '.markdown-editor ul:where(:not([data-type="taskList"]))',
    `.markdown-editor ul:where(:not(${AGENT_SURFACE}, ${AGENT_SURFACE} *, [data-type="taskList"]))`,
  ],
  // ProseMirror 的光标排除：形状像守卫，但是后代选择器，不能并参数。
  [
    '.markdown-editor :where(*:not(.a):not(.b))',
    `.markdown-editor :where(*:not(.a):not(.b))${GUARDED}`,
  ],
  // 已带守卫 → 幂等。
  [
    `.markdown-editor video${GUARDED}::-webkit-media-controls`,
    `.markdown-editor video${GUARDED}::-webkit-media-controls`,
  ],
  // 显式指向 Agent 表面的选择器不加工（它不是为了排除自己）。
  [
    `.markdown-editor ${AGENT_SURFACE} .x`,
    `.markdown-editor ${AGENT_SURFACE} .x`,
  ],
];

for (const [input, expected] of CASES) {
  const actual = guardSelector(input);
  if (actual !== expected) errors.push(`变换自测失败\n  输入: ${input}\n  预期: ${expected}\n  实际: ${actual}`);
}
// 去守卫是加守卫的逆运算（含伪元素与已有排除项）。
for (const [input] of CASES) {
  const roundTrip = guardSelector(stripGuard(guardSelector(input)));
  if (roundTrip !== guardSelector(input)) errors.push(`去守卫不是逆运算: ${input}`);
}
// 作用域判定要能看穿 Vite 的查询串，否则豁免（打印样式）会静默失效。
const SCOPE_CASES = [
  ['/app/styles/editor.css', true],
  ['/app/styles/editor.css?direct', true],
  ['/app/styles/workspace-shell.css', true],
  ['/app/styles/pdf-print.css', false],
  ['/app/styles/pdf-print.css?direct', false],
  ['/app/styles/agent-conversation.css', false],
  ['/app/styles/agent-conversation/composer.css', false],
  ['/app/styles/theme/dark.css', false],
];
for (const [file, expected] of SCOPE_CASES) {
  if (isScopedSheet(file) !== expected) {
    errors.push(`作用域判定错误: ${file} 应为 ${expected ? '在作用域内' : '豁免'}`);
  }
}

// ------------------------------------------------------------ 2. 扫描样式表
const walk = (dir, out = []) => {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.css')) out.push(full);
  }
  return out;
};

let scopedSelectors = 0;
for (const file of walk(STYLES)) {
  const name = relative(STYLES, file).replaceAll('\\', '/');
  const source = readFileSync(file, 'utf8');

  // 2a. 手写守卫一律不许留。
  for (const match of source.matchAll(/:where\(:not\([^()]*\.agent-conversation-surface[^()]*\)\)/g)) {
    const line = source.slice(0, match.index).split('\n').length;
    errors.push(`${name}:${line} 手写了 Agent 边界守卫，删掉它（构建期会自动加）: ${match[0]}`);
  }

  const rules = [];
  postcss.parse(source).walkRules(rule => {
    if (rule.parent?.type === 'atrule' && /keyframes/i.test(rule.parent.name)) return;
    rules.push(rule);
  });
  const ownsEditorSelectors = rules.some(rule => rule.selectors.some(isEditorOwnedSelector));

  // 2b. 带编辑器根类名的样式表必须被变换覆盖，否则规则会静默漏掉守卫。
  if (ownsEditorSelectors && !isScopedSheet(file) && !EXEMPT_SHEETS.has(name)) {
    errors.push(`${name}: 含编辑器选择器但不在作用域内 —— 加进 editor-css-scope.mjs 或登记豁免`);
  }
  if (!ownsEditorSelectors || !isScopedSheet(file)) continue;

  // 2c. 变换后每条编辑器选择器都要带守卫，且不得给别的选择器乱加。
  const built = postcss.parse(applyEditorScope(source));
  const builtRules = [];
  built.walkRules(rule => {
    if (rule.parent?.type === 'atrule' && /keyframes/i.test(rule.parent.name)) return;
    builtRules.push(rule);
  });
  if (builtRules.length !== rules.length) {
    errors.push(`${name}: 变换改变了规则数量 ${rules.length} → ${builtRules.length}`);
    continue;
  }
  rules.forEach((rule, index) => {
    const before = rule.selectors;
    const after = builtRules[index].selectors;
    if (before.length !== after.length) {
      errors.push(`${name}: 变换改变了选择器数量: ${rule.selector}`);
      return;
    }
    before.forEach((selector, position) => {
      const owned = isEditorOwnedSelector(selector);
      const result = after[position];
      if (owned && !result.includes(AGENT_SURFACE)) {
        errors.push(`${name}: 变换后仍缺守卫: ${result}`);
      }
      if (!owned && result.includes(AGENT_SURFACE)) {
        errors.push(`${name}: 非编辑器选择器被加了守卫: ${result}`);
      }
      if (owned) scopedSelectors += 1;
    });
  });

  // 2d. 幂等：dev 下同一文件可能被处理多次。
  const once = applyEditorScope(source);
  if (applyEditorScope(once) !== once) errors.push(`${name}: 变换不幂等（重复施加会再套一层守卫）`);
}

assert.equal(errors.length, 0, `\n${errors.join('\n')}\n`);
console.log(`Editor scope passed: ${scopedSelectors} 条编辑器选择器在构建期获得 Agent 边界守卫，源码 0 条手写。`);
