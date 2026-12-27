#!/usr/bin/env node

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// 默认读 `vite build` 的产物目录；`FLOWIX_WEB_DIST` 让同一个门禁能对任意一份
// 产物复跑（对比两次构建、或在 CI 里检查缓存命中的目录），不必先挪动文件。
const DIST = resolve(ROOT, process.env.FLOWIX_WEB_DIST ?? '.build/web-dist');
const indexPath = join(DIST, 'index.html');
const html = readFileSync(indexPath, 'utf8');
const failures = [];

const manifestPath = join(DIST, '.vite', 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

// 预算断言必须跟「浏览器真的会下载什么」对齐。这里**不**用 manifest 的
// `imports` 走闭包：一个 output chunk 会挂多个 module key，Rollup 也会把同一个
// chunk 记进无关条目的 imports（实测出现过 `@codemirror/lang-angular`「静态引用」
// 属性图标表这种不可能的关系，以及同一份产物在两次构建间闭包相差 167KB、而入口
// chunk 只差 109 字节的情况）。清单只能用来定位 chunk 文件，依赖关系从产物里读。
const EMITTED_IMPORT_RE = /(?:^|[^\w$.])import\s*["'](\.\/[^"']+\.js)["']|from\s*["'](\.\/[^"']+\.js)["']/g;

function emittedImports(file) {
  const source = readFileSync(file, 'utf8');
  const found = new Set();
  let match;
  while ((match = EMITTED_IMPORT_RE.exec(source))) {
    found.add(resolve(dirname(file), match[1] ?? match[2]));
  }
  return found;
}

/** 产物静态闭包：沿真实 `import "./x.js"` 语句递归。 */
function emittedClosure(roots) {
  const files = new Set();
  const stack = [...roots];
  while (stack.length) {
    const file = stack.pop();
    if (!file || files.has(file) || !existsSync(file)) continue;
    files.add(file);
    for (const dependency of emittedImports(file)) stack.push(dependency);
  }
  return files;
}

function measureFiles(files) {
  let raw = 0;
  let gzip = 0;
  for (const file of files) {
    const bytes = readFileSync(file);
    raw += bytes.byteLength;
    gzip += gzipSync(bytes).byteLength;
  }
  return { raw, gzip };
}

/** index.html 里的 <script src>（含 theme-boot.js）就是首屏 JS 的全部入口。 */
const entryScriptFiles = [...html.matchAll(/<script[^>]+src="\.?\/?([^"]+\.js)"/g)]
  .map((match) => resolve(DIST, match[1]));
if (entryScriptFiles.length === 0) failures.push('index.html has no script entry');

const startupFiles = emittedClosure(entryScriptFiles);
const startupGraph = measureFiles(startupFiles);
const startupRawBytes = startupGraph.raw;
const startupGzipBytes = startupGraph.gzip;

// 2026-12-01 实测 994,585 raw / 309,150 gzip（入口 chunk 992KB + theme-boot.js；
// 其余界面由动态 chunk 加载）。上一版按 manifest 闭包记成 1,132,537 / 360,463，
// 那 168KB 差额是清单把「已被动态 chunk 承载的共享块」也算进了启动图。
// 2026-12-10 1.6.9 多维表格交互增加启动图 4,670 raw / 89 gzip；保留约 0.4% 实测余量。
// 2026-12-16 1.6.10 实测 1,021,953 raw / 316,358 gzip；预算保留约 0.2% 余量。
// 2026-12-27 笔记本待办页（todos）的 zh-CN 文案分片随主表进启动图，实测
// 1,025,575 raw / 317,306 gzip；按实测保留约 0.2% 余量。
// 1.6.12 merge: measured startup 1,029,673 raw / 318,478 gzip; retain ~0.2% headroom.
const STARTUP_RAW_BUDGET = 1_032_000;
const STARTUP_GZIP_BUDGET = 319_200;
if (startupRawBytes > STARTUP_RAW_BUDGET) {
  failures.push(`desktop startup JavaScript is ${startupRawBytes} bytes, budget is ${STARTUP_RAW_BUDGET}`);
}
if (startupGzipBytes > STARTUP_GZIP_BUDGET) {
  failures.push(`desktop startup gzip is ${startupGzipBytes} bytes, budget is ${STARTUP_GZIP_BUDGET}`);
}

// 编辑器首开闭包：打开第一篇笔记时，编辑器 chunk **额外**带来的下载量
// （静态闭包减去启动图）。它不进启动图，所以启动预算完全覆盖不到它。
let editorRawBytes = 0;
let editorGzipBytes = 0;
const editorEntryKey = Object.keys(manifest).find((key) => (manifest[key].file ?? '').includes('markdown-editor'));
if (!editorEntryKey) {
  failures.push('manifest has no markdown-editor entry chunk');
} else {
  const editorChunkFile = resolve(DIST, manifest[editorEntryKey].file);
  const editorExtraFiles = [...emittedClosure([editorChunkFile])].filter((file) => !startupFiles.has(file));
  const editorGraph = measureFiles(editorExtraFiles);
  editorRawBytes = editorGraph.raw;
  editorGzipBytes = editorGraph.gzip;
  // 2026-12-01 实测 1,509,749 raw / 465,959 gzip。属性图标表已经离开这条闭包
  // （`IconValueInput` 按需化 + vite.config 对 `property-icon-options-api` 的命名，
  // 见 docs/EDITOR-ARCH-PERF-REVIEW-2026-12-01.md §14）。预算按当前水位守住，
  // 留 ~30KB 给正常增长；再放回图标表会直接撞上这条断言。
  const EDITOR_RAW_BUDGET = 1_540_000;
  const EDITOR_GZIP_BUDGET = 480_000;
  if (editorGraph.raw > EDITOR_RAW_BUDGET) {
    failures.push(`editor first-open JavaScript is ${editorGraph.raw} bytes, budget is ${EDITOR_RAW_BUDGET}`);
  }
  if (editorGraph.gzip > EDITOR_GZIP_BUDGET) {
    failures.push(`editor first-open gzip is ${editorGraph.gzip} bytes, budget is ${EDITOR_GZIP_BUDGET}`);
  }
  // 和启动图同一条理由，只是口径换成「编辑器首开」。源码里已经没有静态引用
  // 图标表的模块了，它唯一能回来的路径就是 Rollup 把它和某个编辑器确实需要的
  // 模块并进同一个 chunk —— 2026-12-01 之前它就是这么躺在里面的。
  const editorIconChunks = editorExtraFiles
    .filter((file) => /property-icon/.test(basename(file)))
    .map((file) => basename(file));
  if (editorIconChunks.length > 0) {
    failures.push(`property icon table entered the editor first-open closure: ${editorIconChunks.join(', ')}`);
  }
}

// 属性图标表是 ~500KB 的纯资产映射，只有「文档真的有图标属性」或打开图标
// 选择器时才需要。它绝不能出现在**启动图**里 —— 那意味着每次开窗都要为它付钱。
const startupIconChunks = [...startupFiles]
  .filter((file) => /property-icon/.test(basename(file)))
  .map((file) => basename(file));
if (startupIconChunks.length > 0) {
  failures.push(`property icon table entered the desktop startup closure: ${startupIconChunks.join(', ')}`);
}

const startupGrammarKeys = [...startupFiles]
  .filter((file) => file.includes('/@shikijs/langs/'))
  .map((file) => basename(file));
if (startupGrammarKeys.length > 0) {
  failures.push(`Shiki grammars entered desktop startup: ${startupGrammarKeys.join(', ')}`);
}

// CSS 总量预算（T4-0 配套，见 docs/architecture-78-to-85-plan.md）。
// 口径：manifest 所有 chunk 的 css 数组去重后汇总（与 JS 启动图同一套 manifest
// 复算方法，避免源码级统计的坑）。
// 2026-10-27 实测基线 559,001 raw / 83,321 gzip（含入口 index-*.css 499 KB
// raw / 70.5 KB gzip、katex、csv/docx preview）。2026-11-11 编辑器气泡叠层
// （链接气泡 / 表格气泡分层）、表格只读态 chrome 与图标 picker 规则把总量推到
// 588,599 raw / 88,064 gzip，同样按「实测 + 2%」记录为债务基线。
// 2026-11-29 的编辑器语义色 token 收口把实测推到约 601 KB raw / 89.4 KB gzip；
// 入口 CSS 为约 526.7 KB。保留 gzip 上限，并把 raw 上限调整到实测值上方约 1.5%。
// 收紧时要先合并同类规则，而不是继续加选择器。
// 2026-12-02 1.6.6 grows CSS slightly (error-copy i18n messages and editor
// fixes). The measured bundle is 628,475 raw (entry CSS: 554,207).
// 2026-12-03 PDF 阅读器自带一份懒加载 CSS（文本层 + 侧栏），实测总量
// 633,974 raw / 94,370 gzip；只在打开 PDF 时下载，但仍计入这一口径。
// 2026-12-04 1.6.7 的登录/注册入口改版把入口 CSS 推到 556,286（v1.6.6 为
// 554,207），按实测值上方约 1.7% 记录新基线；总量口径不变。
// 2026-12-10 1.6.9 多维表格交互增加总 CSS 2,918 raw；保留约 0.2% 实测余量。
// 2026-12-16 1.6.10 实测 644,870 raw / 96,187 gzip；按实测保留约 0.2% 余量。
// 2026-12-27 笔记本待办页（todos）组件样式进入总表，实测 645,448 raw /
// 97,435 gzip；按实测保留约 0.2% 余量。
const CSS_RAW_BUDGET = 652_400;
const CSS_GZIP_BUDGET = 97_950;
const cssFiles = new Set();
for (const chunk of Object.values(manifest)) {
  for (const css of chunk.css ?? []) cssFiles.add(css);
}
let cssRawBytes = 0;
let cssGzipBytes = 0;
const cssReport = [];
for (const css of cssFiles) {
  const bytes = readFileSync(resolve(DIST, css));
  const gzip = gzipSync(bytes).byteLength;
  cssRawBytes += bytes.byteLength;
  cssGzipBytes += gzip;
  cssReport.push([css, bytes.byteLength, gzip]);
}
if (cssRawBytes > CSS_RAW_BUDGET) {
  failures.push(`all CSS is ${cssRawBytes} bytes, budget is ${CSS_RAW_BUDGET}`);
}
if (cssGzipBytes > CSS_GZIP_BUDGET) {
  failures.push(`all CSS gzip is ${cssGzipBytes} bytes, budget is ${CSS_GZIP_BUDGET}`);
}
if (process.argv.includes('--css-report')) {
  cssReport.sort((a, b) => b[2] - a[2]);
  console.log('CSS chunks by gzip:');
  for (const [file, raw, gzip] of cssReport) {
    console.log(`  ${file}  ${raw} raw / ${gzip} gzip`);
  }
}

const optionalHeavyChunks = ['mermaid', 'shiki', 'katex', 'cytoscape'];
for (const name of optionalHeavyChunks) {
  if (new RegExp(`modulepreload[^>]+${name}`, 'i').test(html)) {
    failures.push(`optional ${name} chunk is preloaded by index.html`);
  }
}

function referencedAsset(pattern, label, maxBytes) {
  const match = html.match(pattern);
  if (!match) {
    failures.push(`index.html has no ${label} asset`);
    return;
  }
  const path = resolve(DIST, match[1]);
  const bytes = statSync(path).size;
  if (bytes > maxBytes) {
    failures.push(`${label} is ${bytes} bytes, budget is ${maxBytes}`);
  }
}

// 入口 chunk 单独设线：它是首帧唯一的阻塞脚本，规模几乎等于整个启动图
// （只差 theme-boot.js 的 2.4KB）。**必须按 manifest 的 index.html 条目定位**，
// 不能按 index.html 里第一个 `<script src>` 取 —— 那个一直是 theme-boot.js，
// 2026-11-11 以来这条断言实际测的是 2,388 字节，写 700,000 的阈值永远不可能
// 失败（2026-12-08 修正，当时真实入口 chunk 已是 999,148）。数值不再单独维护，
// 直接从 STARTUP_RAW_BUDGET 留出 3KB theme-boot 空间，两条线不会各说一套。
const entryChunkFile = manifest['index.html']?.file;
if (!entryChunkFile) {
  failures.push('manifest has no index.html entry chunk');
} else if (!html.includes(entryChunkFile)) {
  // 防止「断言测了个没人下载的文件」再次发生：manifest 的入口必须真的出现在 HTML 里。
  failures.push(`manifest entry ${entryChunkFile} is not referenced by index.html`);
} else {
  const entryBytes = statSync(resolve(DIST, entryChunkFile)).size;
  const ENTRY_JS_BUDGET = STARTUP_RAW_BUDGET - 3_000;
  if (entryBytes > ENTRY_JS_BUDGET) {
    failures.push(
      `entry JavaScript ${entryChunkFile} is ${entryBytes} bytes, budget is ${ENTRY_JS_BUDGET} ` +
        `(startup budget ${STARTUP_RAW_BUDGET} minus theme-boot slack)`,
    );
  }
}
// 2026-11-29 实测 526,704 raw；语义色 token 别名让 editor styles 更易维护，
// 保留约 1% 余量，继续拦截大幅样式回退。2026-12-04 登录/注册改版实测
// 556,286，按实测 + 1.7% 记录。
referencedAsset(/<link[^>]+href="([^"]+\.css)"/, 'entry CSS', 570_100);

const interFonts = readdirSync(join(DIST, 'assets')).filter((name) =>
  /^inter-.*\.(?:woff2?|ttf)$/i.test(name),
);
if (interFonts.length > 12) {
  failures.push(`Inter emits ${interFonts.length} font files, budget is 12`);
}
if (interFonts.some((name) => !name.endsWith('.woff2'))) {
  failures.push(`legacy Inter font formats emitted: ${interFonts.map(basename).join(', ')}`);
}

if (failures.length) {
  console.error(`\n❌ Web bundle budget failed\n\n${failures.map((item) => `  ${item}`).join('\n')}\n`);
  process.exit(1);
}

console.log(
  `✓ Web bundle budget passed (entry chunk: ${entryChunkFile}; startup JS: ${startupRawBytes} raw / ${startupGzipBytes} gzip; ` +
    `editor first-open: ${editorRawBytes} raw / ${editorGzipBytes} gzip; ` +
    `all CSS: ${cssRawBytes} raw / ${cssGzipBytes} gzip; Inter fonts: ${interFonts.length}/12)`,
);
