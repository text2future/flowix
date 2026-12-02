// 编辑器样式表的 Agent 边界守卫：从「手抄 465 处」改为「构建期统一施加」。
//
// 背景：`.markdown-editor` 内部可以嵌套 Agent 会话（会话输入框本身就是一个
// `.tiptap`），因此每一条「编辑器拥有」的规则都必须在**目标元素**上排除
// `.agent-conversation-surface` 子树，否则编辑器的段落缩进 / 表格填充会渗进
// 会话消息与输入框。这个排除以前靠人工在 10 个样式表的 465 处选择器上各抄一遍
// `:where(:not(.agent-conversation-surface, .agent-conversation-surface *))`，
// 抄漏了没有编译期后果 —— `check-agent-style-boundaries.mjs` 确实抓到过 2 条漏抄，
// 但它自己没进 CI，所以一直红着。
//
// 这里把「哪个选择器需要守卫」写成一条可判定的规则：
//   选择器里出现 `.markdown-editor` / `.tiptap` / `.ProseMirror` 这三个编辑器
//   根类名之一 → 它的目标元素必须带边界守卫。
// 由 postcss 在构建期施加，源码里一个守卫都不写。
//
// 为什么不是 `@scope (.markdown-editor) to (.agent-conversation-surface)`：
// 1. `@scope` 只作用于「目标在 .markdown-editor 之内」的选择器，但有 6 条带守卫
//    的规则目标并不在那个子树里（body 级拖拽预览 5 条、全局 `.tiptap` 1 条），
//    用 @scope 会把它们整条丢掉或收窄；
// 2. `@scope` 会引入 proximity 作用域语义并改变层叠顺序，不是等价替换；
// 3. WKWebView（Tauri / iOS）对 `@scope` 的支持取决于系统版本，桌面端最低
//    系统版本没锁到 Safari 17.4。
// 因此采用「语义等价变换」：守卫仍是 `:where(:not(...))`（零特异性）。
// 迁移时用两种独立方式核对过等价性：
//   1. 452 条编辑器选择器逐条 strip→apply：396 条逐字节一致，43 条只差守卫在
//      同一个复合选择器内的位置，10 条的「祖先守卫」被目标守卫蕴含，2 条原本
//      漏抄的被补上，1 条已有 `:not()` 的合并了参数顺序；
//   2. 改动前后各跑一次 `npm run build`，对 index CSS 做序列 diff：差异集合与
//      上面完全重合，声明部分逐字节相同。

import { readFile } from 'node:fs/promises';
import postcss from 'postcss';
import selectorParser from 'postcss-selector-parser';

export const AGENT_SURFACE = '.agent-conversation-surface';
/** `:not()` 里必须出现的两个参数：表面自身与它的后代。 */
export const AGENT_GUARD_ARGS = [AGENT_SURFACE, `${AGENT_SURFACE} *`];
export const AGENT_GUARD = `:where(:not(${AGENT_GUARD_ARGS.join(', ')}))`;

/** 编辑器根类名。命中即视为「编辑器拥有」的选择器。 */
const EDITOR_ROOT_RE = /\.(?:markdown-editor|tiptap|ProseMirror)(?![\w-])/;

/**
 * 不需要守卫的样式表：
 * - `agent-conversation*`：Agent 自己拥有这些类，不依赖编辑器宿主（另有门禁）；
 * - `theme/*`：只有调色板变量，没有选择器语义；
 * - `pdf-print.css`：只作用于打印媒体，历史上从未进入守卫体系，本轮不动它，
 *   但由 check 脚本断言它仍是唯一豁免的样式表。
 */
const EXCLUDED_SHEETS = [
  /(^|\/)agent-conversation\.css$/,
  /(^|\/)agent-conversation\//,
  /(^|\/)theme\//,
  /(^|\/)pdf-print\.css$/,
];

/** 伪元素：守卫必须插在它们之前（`video:where(...)::-webkit-media-controls`）。 */
const PSEUDO_ELEMENTS = new Set([
  'before', 'after', 'first-line', 'first-letter', 'selection', 'placeholder',
  'marker', 'backdrop', 'file-selector-button', 'part', 'slotted', '-webkit-scrollbar',
  '-webkit-media-controls', '-webkit-media-controls-enclosure', '-webkit-media-controls-panel',
  '-webkit-input-placeholder', '-webkit-slider-thumb', '-webkit-slider-runnable-track',
]);

export function isEditorOwnedSelector(selector) {
  return EDITOR_ROOT_RE.test(selector);
}

export function isScopedSheet(filename) {
  if (!filename) return false;
  // 防御性处理：Vite 会在模块 id 上挂 `?direct` / `?used` 之类的查询串，
  // 直接拿它跑后缀匹配会让豁免失效（`pdf-print.css?direct` 会被当成未登记
  // 的编辑器样式表）。当前构建里 opts.from 没有查询串，行为不变，
  // 但这条判定被 check-editor-scope 的用例钉住了，不会等到线上才发现。
  const normalized = filename.replaceAll('\\', '/').replace(/[?#].*$/, '');
  if (!normalized.endsWith('.css')) return false;
  return !EXCLUDED_SHEETS.some(pattern => pattern.test(normalized));
}

const isPseudoElement = node => node.type === 'pseudo'
  && (node.value.startsWith('::') || PSEUDO_ELEMENTS.has(node.value.slice(1)));

const hasAgentGuard = node => node.toString().includes(AGENT_SURFACE);

/** 解析一段选择器文本，返回 `:where(:not(...))` 的 pseudo 节点。 */
function guardNodeFrom(text) {
  return selectorParser().astSync(text).first.first;
}

function notArgsOf(pseudo) {
  // 只认「目标元素排除」这一种形态：`:where(:not(a, b))`。
  // `:where(*:not(x):not(y))` 是后代选择器（ProseMirror 的光标排除），
  // 形状相近但语义完全不同，不能往里并参数。
  const inner = pseudo.nodes?.length === 1 ? pseudo.nodes[0] : null;
  if (!inner || inner.type !== 'selector' || inner.nodes?.length !== 1) return null;
  const not = inner.nodes[0];
  if (not.type !== 'pseudo' || not.value !== ':not') return null;
  return not.nodes.map(child => child.toString().trim()).join(', ');
}

/**
 * 给一个选择器加上 Agent 边界守卫。
 *
 * - 已经带守卫（`：where(:not(...))` 里出现表面类名）→ 原样返回；
 * - 目标复合选择器里已有一个「非 Agent」的 `:where(:not(...))`（例如排除
 *   `.table-reference-node`）→ 把 Agent 参数并进**同一个** `:not()`，保持零特异性，
 *   避免多出一层 `:not()` 把特异性抬起来；
 * - 否则在目标复合选择器末尾、伪元素之前插入 `:where(:not(...))`。
 */
export function guardSelector(selector) {
  if (selector.includes(AGENT_SURFACE)) return selector;

  const processor = selectorParser(root => {
    for (const sel of root.nodes) {
      const nodes = sel.nodes;
      if (!nodes?.length) continue;

      // 目标复合选择器的边界：末尾的伪元素不属于元素本身。
      let end = nodes.length;
      while (end > 0 && isPseudoElement(nodes[end - 1])) end -= 1;
      // 复合选择器的起点：最后一个组合符之后。
      let start = end - 1;
      while (start > 0 && nodes[start - 1].type !== 'combinator') start -= 1;

      const compound = nodes.slice(start, end);
      const existing = compound.find(node => node.type === 'pseudo'
        && node.value === ':where'
        && notArgsOf(node) !== null);

      if (existing) {
        if (hasAgentGuard(existing)) continue;
        const rest = notArgsOf(existing);
        // 并进同一个 `:not()`，保持零特异性（拆成两个 :not 会抬特异性）。
        const merged = guardNodeFrom(
          `:where(:not(${[...AGENT_GUARD_ARGS, ...(rest ? [rest] : [])].join(', ')}))`,
        );
        sel.insertBefore(existing, merged);
        sel.removeChild(existing);
        continue;
      }

      // 插在「元素本体」之后、状态伪类（:hover / :empty）与伪元素之前。
      // 复合选择器内部顺序不影响匹配与特异性（都是同一个合取），这里选这个
      // 位置只是因为它是手写时代的多数写法，diff 最容易读。
      let insertAt = end;
      for (let index = end - 1; index >= start; index -= 1) {
        if (nodes[index].type !== 'pseudo') { insertAt = index + 1; break; }
      }
      nodes.splice(insertAt, 0, guardNodeFrom(AGENT_GUARD));
    }
  });

  return processor.processSync(selector, { lossless: true });
}

/** `guardSelector` 的逆操作：把 Agent 参数从守卫里摘掉（供迁移脚本使用）。 */
export function stripGuard(selector) {
  if (!selector.includes(AGENT_SURFACE)) return selector;

  const processor = selectorParser(root => {
    for (const sel of root.nodes) {
      // 一个选择器里可能有多层守卫（`pre:where(..) code:where(..)`），全部摘掉。
      for (const node of [...(sel.nodes ?? [])]) {
        if (node.type !== 'pseudo' || node.value !== ':where') continue;
        const rest = notArgsOf(node);
        if (rest === null) continue;
        const kept = rest
          .split(/,\s*/)
          .filter(arg => arg !== AGENT_SURFACE && arg !== `${AGENT_SURFACE} *`);
        if (kept.length === rest.split(/,\s*/).length) continue;
        if (!kept.length) {
          sel.removeChild(node);
        } else {
          sel.insertBefore(node, guardNodeFrom(`:where(:not(${kept.join(', ')}))`));
          sel.removeChild(node);
        }
      }
    }
  });

  return processor.processSync(selector, { lossless: true });
}

/**
 * 按顶层逗号切分选择器列表，保留每段原始前后空白。
 * 直接给 `rule.selectors` 赋值会按第一个逗号的既有分隔符重排整串，
 * 多行选择器列表会被压成一行 —— 那样每次构建都在改格式，diff 里看不出真正改了什么。
 */
function splitSelectorList(raw) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let index = 0; index < raw.length; index += 1) {
    const ch = raw[index];
    if (quote) {
      if (ch === '\\') index += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (ch === ',' && depth === 0) { parts.push(raw.slice(start, index)); start = index + 1; }
  }
  parts.push(raw.slice(start));
  return parts;
}

/** 逐条改写选择器文本，分隔符与缩进沿用原样。 */
export function mapSelectorList(raw, transform) {
  return splitSelectorList(raw).map((part) => {
    const lead = part.match(/^\s*/)[0];
    const trail = part.match(/\s*$/)[0];
    const core = part.slice(lead.length, part.length - trail.length);
    if (!core || !isEditorOwnedSelector(core)) return part;
    return lead + transform(core) + trail;
  }).join(',');
}

/** 就地改写一条规则的选择器；等值时不动，保证幂等与格式稳定。 */
export function transformRule(rule, transform) {
  if (rule.parent?.type === 'atrule' && /keyframes/i.test(rule.parent.name)) return false;
  if (!rule.selectors.some(isEditorOwnedSelector)) return false;
  const raw = rule.raws?.selector?.raw ?? rule.selector;
  const next = mapSelectorList(raw, transform);
  if (next === raw) return false;
  rule.selector = next;
  if (rule.raws) rule.raws.selector = undefined;
  return true;
}

function transformSheet(css, transform) {
  const root = postcss.parse(css);
  root.walkRules(rule => { transformRule(rule, transform); });
  return root.toString();
}

/** 源码（不含守卫）→ 交付样式（每条编辑器规则都带守卫）。 */
export function applyEditorScope(css) {
  return transformSheet(css, guardSelector);
}

/** Vite 用的 postcss 插件。 */
export function editorScopePlugin() {
  return {
    postcssPlugin: 'flowix-editor-scope',
    Once(root, { result }) {
      if (!isScopedSheet(result.opts.from)) return;
      root.walkRules(rule => { transformRule(rule, guardSelector); });
    },
  };
}

/**
 * esbuild 用的 CSS 加载器：三个浏览器探针（缩进 / 标签布局 / Agent 边界）
 * 用 esbuild 打包 `import 'xxx.css'`。它们不经过 PostCSS，必须在这里补上
 * 同一条变换，否则探针会在「没有守卫的样式表」上断言。
 */
export function editorScopeEsbuildPlugin() {
  return {
    name: 'flowix-editor-scope',
    setup(build) {
      build.onLoad({ filter: /\.css$/ }, async (args) => ({
        contents: await readFile(args.path, 'utf8').then(css => (
          isScopedSheet(args.path) ? applyEditorScope(css) : css
        )),
        loader: 'css',
      }));
    },
  };
}
