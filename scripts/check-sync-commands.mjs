#!/usr/bin/env node
// 同步 Tauri command 不得碰磁盘 / SQLite / 加密。
//
// 背景：非 async 的 `#[tauri::command]` 在窗口事件线程上执行。一次大文件保存
// 或一次索引刷新就足以让整窗定住（2026-12 实测：`write_file` 每次自动保存都走
// atomic write + SQLite 事务 + collection 刷新）。脱敏做法只有一种：
// `async fn` + `crate::document_io::run`（4 槽信号量 + slow-io 日志），或像
// `delete_folder` 那样 `tauri::async_runtime::spawn_blocking`。
//
// 这条门禁锁住已修好的部分，也拦住下一次「顺手写个同步命令」。
//
// 白名单必须是一次显式、可 review 的改动；条目消失（命令被删或已改 async）时
// 也必须一起清掉，否则名单会腐烂成事实上的免检。
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const SRC_ROOT = resolve(REPO_ROOT, 'app/flowix-desktop/src');

/** 阻塞信号：命中任意一条就要求该命令是 async。 */
const BLOCKING_PATTERNS = [
  /\bfs::/,
  /\bread_dir\b/,
  /\bConnection::open\b/,
  /\bcanonicalize\b/,
  /\batomic_(?:write|create)_bytes\b/,
  /\bSha256\b|\bHmac\b|\bblake\b/,
  /\bstd::thread::sleep\b/,
  /\bstd::process::Command\b/,
];

/**
 * 尚未迁移的同步命令：键是 `相对路径::命令名`，值写清为什么还没动。
 * 允许存在的理由只有两类——「阻塞工作已在别处卸载」和「已识别、明确排期待迁移」。
 * 后者必须带着它属于哪一批，否则名单会变成永久免检。
 *
 * 2026-12：这批已全部迁完（save/create/delete、notebook 增删、模板、版本、
 * 云端恢复、PDF 批注、外部文件引用、用默认应用打开、Codex 配置），名单清空。
 * 它继续留在这里是为了让下一次「确有理由」的豁免必须显式写进来、可 review。
 */
const ALLOWED = new Map([
  // 空。新增豁免请写 `['路径::命令名', '为什么只能同步 + 阻塞工作在哪卸载了']`。
]);

const slash = (path) => path.replaceAll(sep, '/');

function walk(dir) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'target' || entry.startsWith('.')) continue;
    const full = resolve(dir, entry);
    if (statSync(full).isDirectory()) found.push(...walk(full));
    else if (entry.endsWith('.rs')) found.push(full);
  }
  return found;
}

/**
 * 把字符串/字符/注释换成等长空白，避免 `"{}"`、`b'}'`、`// }` 干扰括号配对。
 * 只需要长度不变，不需要保留内容。
 */
function blankNonCode(source) {
  const out = [...source];
  const blank = (from, to) => {
    for (let i = from; i < to; i += 1) if (out[i] !== '\n') out[i] = ' ';
  };
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (ch === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? source.length : end;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (ch === 'r' && (source[i + 1] === '"' || source[i + 1] === '#')) {
      const match = /^r#*"/.exec(source.slice(i));
      if (match) {
        const hashes = match[0].length - 2;
        const closing = `"${'#'.repeat(hashes)}`;
        const end = source.indexOf(closing, i + match[0].length);
        const stop = end === -1 ? source.length : end + closing.length;
        blank(i, stop);
        i = stop;
        continue;
      }
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < source.length && source[j] !== '"') {
        if (source[j] === '\\') j += 1;
        j += 1;
      }
      blank(i, Math.min(j + 1, source.length));
      i = Math.min(j + 1, source.length);
      continue;
    }
    if (ch === "'") {
      // 字符字面量（'x'、'\n'）与生命周期（'a）在剥掉字符串后可以粗判：
      // 只有形如 'x' / '\x' 的才当字面量，其余当代码。
      const closing = source[i + 1] === '\\' ? i + 3 : i + 2;
      if (source[closing] === "'") {
        blank(i, closing + 1);
        i = closing + 1;
        continue;
      }
    }
    i += 1;
  }
  return out.join('');
}

function matchBrace(source, openIndex) {
  let depth = 0;
  for (let i = openIndex; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

const problems = [];
const seenAllowlist = new Set();
const stats = { total: 0, sync: 0, blockers: 0 };

for (const file of walk(SRC_ROOT)) {
  const source = readFileSync(file, 'utf8');
  const code = blankNonCode(source);
  const id = slash(relative(SRC_ROOT, file));
  const attr = /#\[tauri::command[^\]]*\]/g;
  let match;
  while ((match = attr.exec(code))) {
    const signature = /^\s*(?:pub\s+)?(?<isAsync>async\s+)?fn\s+(?<name>\w+)/.exec(code.slice(attr.lastIndex));
    if (!signature) continue;
    const open = code.indexOf('{', attr.lastIndex + signature[0].length);
    if (open === -1) continue;
    const close = matchBrace(code, open);
    if (close === -1) continue;
    const name = signature.groups.name;
    const isAsync = Boolean(signature.groups.isAsync);
    const body = code.slice(open, close);
    stats.total += 1;
    if (isAsync) continue;
    stats.sync += 1;

    const hits = BLOCKING_PATTERNS.filter((pattern) => pattern.test(body));
    // spawn_blocking 已经把活挪走了，同步外壳不算违规。
    if (hits.length === 0 || /\bspawn_blocking\b/.test(body)) continue;
    stats.blockers += 1;

    const key = `${id}::${name}`;
    if (ALLOWED.has(key)) {
      seenAllowlist.add(key);
      continue;
    }
    problems.push(
      `${id}:${name} 是同步命令，函数体里直接做阻塞 IO（${hits.map(String).join(' , ')}）。` +
        `改成 async fn + crate::document_io::run，或像 delete_folder 那样 spawn_blocking；` +
        `确有理由就先在 check-sync-commands.mjs 的 ALLOWED 里写清楚。`,
    );
  }
}

for (const key of ALLOWED.keys()) {
  if (!seenAllowlist.has(key)) {
    problems.push(
      `${key}: ALLOWED 条目已失效（命令已改成 async、改名或删除），请从白名单里删掉（理由：${ALLOWED.get(key)}）`,
    );
  }
}

if (problems.length > 0) {
  console.error('\n❌ 同步命令阻塞检查失败\n');
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error('');
  process.exit(1);
}

console.log(
  `✓ 同步命令阻塞检查通过（${stats.total} 条命令：${stats.sync} sync / ${stats.total - stats.sync} async，` +
    (stats.blockers === 0
      ? '同步命令里已经没有阻塞 IO）'
      : `sync 中仍有阻塞 IO 的 ${stats.blockers} 条全部在册）`),
);
