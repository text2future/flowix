/**
 * 把本地 vendored 的 tiptap 包映射到仓库源码。
 *
 * 这些包在 `package.json` 里是 `file:` 依赖（36 个，全部落在
 * `app/flowix-web/features/editor/` 下），本意是「仓库里的源码就是包本体」。
 * 但解析并不由 package.json 决定：只要 `node_modules/@tiptap/*` 是**实体目录**
 * （安装时被材料化成了上游发布包），`import '@tiptap/starter-kit'` 拿到的就是
 * `dist/index.js`，仓库里的 `src` 在运行时根本没被加载 —— 改它等于改死代码，
 * 且不会有任何报错。
 *
 * 所以 alias 不能只挑几个包手写（2026-12 之前只映射了 core / markdown / core 的
 * jsx-runtime，starter-kit 就是漏网的那个，`tiptap-resolution.test.ts` 的恒等断言
 * 因此长期失败）。这里改成**从 `file:` 依赖 + 各包 `exports` 自动生成**：
 *
 *   - 唯一的真源是各包的 `package.json`，新增包不需要回来改配置；
 *   - `exports` 的每个子路径（`@tiptap/pm/state`、`@tiptap/extension-list/item`
 *     ……）都映射到对应的 `src/*.ts`，避免子路径绕回 `node_modules` 的 dist；
 *   - 按 `find` 长度倒序返回，否则 `@tiptap/extension-list` 会以「前缀匹配」抢走
 *     `@tiptap/extension-list/item`。
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/**
 * 列出所有本地 vendored 包。
 *
 * @param {string} repoRoot 仓库根目录
 * @returns {{ name: string, dir: string, exports: Record<string, string> }[]}
 */
export function listLocalTiptapPackages(repoRoot) {
  const pkg = readJson(resolve(repoRoot, 'package.json'));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const packages = [];
  for (const [name, spec] of Object.entries(deps)) {
    if (!name.startsWith('@tiptap/') || !spec.startsWith('file:')) continue;
    const dir = resolve(repoRoot, spec.slice('file:'.length));
    const manifest = resolve(dir, 'package.json');
    if (!existsSync(manifest)) continue;
    const { exports: entries } = readJson(manifest);
    packages.push({ name, dir, exports: entries ?? {} });
  }
  packages.sort((a, b) => a.name.localeCompare(b.name));
  return packages;
}

/**
 * 生成 vite / vitest 的 `resolve.alias` 条目（含子路径）。
 *
 * @param {string} repoRoot 仓库根目录
 * @returns {{ find: string, replacement: string }[]}
 */
export function createLocalTiptapAliases(repoRoot) {
  const aliases = [];
  for (const { name, dir, exports: entries } of listLocalTiptapPackages(repoRoot)) {
    for (const [subpath, target] of Object.entries(entries)) {
      if (typeof target !== 'string') continue;
      aliases.push({
        find: subpath === '.' ? name : `${name}/${subpath.replace(/^\.\//, '')}`,
        replacement: resolve(dir, target),
      });
    }
  }
  // 长 key 优先：字符串 find 是前缀匹配，短 key 会把子路径一起吃掉。
  aliases.sort((a, b) => b.find.length - a.find.length);
  return aliases;
}

/**
 * 生成 `tsconfig.json` 的 `paths` 条目。
 *
 * 类型解析必须和运行时看到同一份文件：否则 `tsc` 拿 `dist/*.d.ts`、运行时拿
 * `src/*.ts`，源码里的改动会「类型上生效、运行时无效」。
 *
 * @param {string} repoRoot 仓库根目录
 * @returns {Record<string, string[]>}
 */
export function createLocalTiptapPaths(repoRoot) {
  /** @type {Record<string, string[]>} */
  const paths = {};
  for (const { name, dir, exports: entries } of listLocalTiptapPackages(repoRoot)) {
    for (const [subpath, target] of Object.entries(entries)) {
      if (typeof target !== 'string') continue;
      const key = subpath === '.' ? name : `${name}/${subpath.replace(/^\.\//, '')}`;
      const fromRepoRoot = `${dir.slice(repoRoot.length + 1).replace(/\\/g, '/')}/${target.replace(/^\.\//, '')}`;
      paths[key] = [fromRepoRoot];
    }
  }
  return paths;
}
