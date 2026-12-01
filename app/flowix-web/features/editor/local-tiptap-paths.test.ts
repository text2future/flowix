import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  createLocalTiptapPaths,
  listLocalTiptapPackages,
} from '../../../../scripts/local-tiptap-aliases.mjs';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/**
 * `tsconfig.json` 是 JSONC，`JSON.parse` 不认注释。这里只剥**独占一行**的块注释：
 * 用宽松的 `/\/\*[\s\S]*?\*\//` 会从 `"@/*"` 这条映射里的 `/*` 开始一直吃到后面
 * 的 `/* Linting *\/`，把整个 paths 段吞掉，然后报「Bad control character」。
 */
function readTsconfigPaths(): Record<string, string[]> {
  const raw = readFileSync(resolve(REPO_ROOT, 'tsconfig.json'), 'utf8');
  const stripped = raw.replace(/^[ \t]*\/\*[\s\S]*?\*\/[ \t]*$/gm, '');
  return JSON.parse(stripped).compilerOptions.paths ?? {};
}

/**
 * 这些断言守的是「同一份源码」这件事，而不是某个别名写没写：
 *
 *   - vendored 包一旦有 `file:` 依赖但没被映射，运行时和类型解析就会各自偷偷
 *     落回 `node_modules` 里那份上游发布包（`dist/index.js` + `dist/index.d.ts`），
 *     仓库下的 `src` 改动**静默失效**；
 *   - `@tiptap/starter-kit` 就是 2026-12 之前漏掉的那个，`tiptap-resolution` 的
 *     恒等断言因此长期红着，而产品侧没有任何报错。
 *
 * vite / vitest 的 alias 由 `package.json` 现场生成，所以这里主要盯 tsconfig：
 * 它是唯一需要手写、也唯一会悄悄漂的地方。
 */
describe('本地 vendored tiptap 包解析', () => {
  it('全部 file: 依赖都落在仓库内', () => {
    const packages = listLocalTiptapPackages(REPO_ROOT);
    expect(packages.length).toBeGreaterThan(0);
    for (const { name, dir } of packages) {
      expect(dir.startsWith(REPO_ROOT), `${name} 解析到了仓库外：${dir}`).toBe(true);
      expect(dir, `${name} 落到了 node_modules`).not.toContain('node_modules');
    }
  });

  it('tsconfig.paths 覆盖每个包的每条 exports，且指向仓库源码', () => {
    const expected = createLocalTiptapPaths(REPO_ROOT);
    const actual = readTsconfigPaths();
    const missing = Object.keys(expected).filter((key) => !(key in actual));
    expect(missing, `tsconfig.paths 缺少：${missing.join(', ')}`).toEqual([]);
    for (const [key, [target]] of Object.entries(expected)) {
      expect(actual[key], `${key} 的 paths 目标不一致`).toEqual([target]);
    }
  });
});
