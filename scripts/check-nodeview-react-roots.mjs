#!/usr/bin/env node
// NodeView 不得自建 React root。
//
// 背景：三个引用块原本各用一个 createRoot，销毁时机落在 ProseMirror 的同步
// destroy() 里，与 React 提交周期冲突（在提交期卸载另一个 root）。迁到
// NodeViewPortalStore 之后，NodeView 只登记「我要渲染什么」，生命周期归 React。
// 这条门禁把「已经修好的」锁住，也让下一个 NodeView 没机会再走那条路。
//
// 两条规则：
//   1. 命名看着像 NodeView 的模块、或自己在 addNodeView 里返回实例的模块，
//      一律不得 import react-dom/client；
//   2. 全仓每一处 react-dom/client 都必须在 ALLOWED 里登记理由。新出现的引用
//      会直接失败 —— 加白名单必须是一次显式的、可被 review 的改动。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const WEB_ROOT = resolve(REPO_ROOT, 'app/flowix-web');

/** 合法持有 React root 的地方：全都不在 ProseMirror 的 NodeView 生命周期里。 */
const ALLOWED = new Map([
  ['entrypoints/desktop.tsx', '应用入口'],
  ['mock/actionable-notice.tsx', '静态 mock 页'],
  ['mock/created-document-notices.tsx', '静态 mock 页'],
  ['features/agent/conversation/surface-controller.ts', 'Agent 会话浮层的命令式宿主'],
  ['features/agent/conversation/ui/composer/composer-controller.ts', '输入框按钮的挂载点'],
  ['features/agent/conversation/ui/composer/send-button-renderer.tsx', '输入框按钮的挂载点'],
  ['features/agent/conversation/ui/settings/pi-settings-dialog.tsx', '命令式对话框'],
  ['features/agent/conversation/ui/cloud-access/cloud-credits-dialog.tsx', '命令式对话框'],
  ['features/cloud-billing/public/payment-dialog.ts', '命令式对话框'],
  ['features/preferences/public/cloud-login-dialog.ts', '命令式对话框'],
  ['features/collection/reference-picker.tsx', '弹出式选择器（body portal 宿主）'],
  ['features/document/properties/frontmatter/property-editor.ts', '属性编辑浮层里的日期/选择器控件'],
  ['features/document/properties/frontmatter/icon-menu.ts', '图标菜单浮层'],
  ['features/editor/extensions/shared/suggestion-menu.tsx', '斜杠/提及菜单浮层（body 级，不属于 NodeView）'],
  ['features/editor/extensions/slash-menu/slash-menu.tsx', '斜杠菜单浮层（body 级，不属于 NodeView）'],
  ['lib/render-react-element.ts', '把图标组件一次性渲染成 DOM 节点（同步挂载→取节点→立即卸载），替代react-dom/server；不参与任何 NodeView 的 destroy 生命周期'],
]);

const NODE_VIEW_NAME = /(?:^|[-/])(?:node-view|reference-node)\.(?:ts|tsx)$/;
const REACT_DOM_CLIENT = /from\s+['"]react-dom\/client['"]/;
const ADD_NODE_VIEW = /\baddNodeView\s*[(:]/;

const slash = (path) => path.replaceAll(sep, '/');
const isTest = (path) => /\.(?:test|spec)\.(?:ts|tsx)$/.test(path);

function walk(dir) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = resolve(dir, entry);
    if (statSync(full).isDirectory()) found.push(...walk(full));
    else if (/\.(?:ts|tsx)$/.test(entry)) found.push(full);
  }
  return found;
}

const files = walk(WEB_ROOT).filter((path) => !isTest(path));
const problems = [];
const registered = new Set();

for (const file of files) {
  const source = readFileSync(file, 'utf8');
  if (!REACT_DOM_CLIENT.test(source)) continue;
  const id = slash(relative(WEB_ROOT, file));
  registered.add(id);

  // 规则 1：NodeView 形态的模块一个都不许。
  if (NODE_VIEW_NAME.test(id) || ADD_NODE_VIEW.test(source)) {
    problems.push(`${id}: NodeView 不得自建 React root，请改用 @shared/lib/node-view-portal（见 react-portal-node-view.ts）`);
    continue;
  }
  // 规则 2：其余位置必须登记。
  if (!ALLOWED.has(id)) {
    problems.push(`${id}: 新增的 react-dom/client 引用。若确实与 NodeView 生命周期无关，请在 check-nodeview-react-roots.mjs 的 ALLOWED 里补一行理由`);
  }
}

// 白名单要跟着代码走：文件删了或不再引用，条目必须一起清掉，否则名单会腐烂。
for (const [id, reason] of ALLOWED) {
  if (!registered.has(id)) problems.push(`${id}: ALLOWED 里的条目已失效（文件不存在或不再 import react-dom/client），请删除该条（理由：${reason}）`);
}

if (problems.length > 0) {
  console.error('❌ NodeView React root 检查失败：\n');
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error('');
  process.exit(1);
}

console.log(`✓ NodeView React root 检查通过（${registered.size} 处命令式挂载均已登记）`);
