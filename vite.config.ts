import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { mkdirSync, writeFileSync } from "node:fs";
import { createLocalTiptapAliases } from "./scripts/local-tiptap-aliases.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const frontendRoot = resolve(__dirname, "app/flowix-web");

/**
 * Dev-only sink for `app/open-bench.ts`. The WebView CSP only allows
 * `connect-src 'self'`, so a collector on another port would be blocked; the
 * Vite dev server is the one origin the app can already reach, so the benchmark
 * posts here and this middleware writes the payload where a shell can read it.
 */
function openBenchReport(): Plugin {
  return {
    name: "flowix-open-bench-report",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__open-bench-report", (request, response) => {
        if (request.method !== "POST") {
          response.statusCode = 405;
          response.end();
          return;
        }
        const chunks: Buffer[] = [];
        request.on("data", (chunk: Buffer) => chunks.push(chunk));
        request.on("end", () => {
          // A failed write must answer 500 rather than throw inside middleware:
          // the benchmark treats an unanswered POST as "the run never finished".
          try {
            const body = Buffer.concat(chunks);
            // `open-bench` posts a one-off `probe` when it installs, just to
            // prove the endpoint is reachable. Answer it without writing a file,
            // otherwise one stub per page load buries the real reports.
            if ((JSON.parse(body.toString("utf8")) as { probe?: unknown }).probe !== undefined) {
              response.setHeader("content-type", "application/json");
              response.end(JSON.stringify({ ok: true, probe: true }));
              return;
            }
            const directory = resolve(__dirname, ".build/open-bench");
            mkdirSync(directory, { recursive: true });
            const file = resolve(directory, `report-${Date.now()}.json`);
            writeFileSync(file, body);
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ ok: true, file }));
          } catch (error) {
            response.statusCode = 500;
            response.end(JSON.stringify({
              ok: false,
              error: error instanceof Error ? error.message : String(error),
            }));
          }
        });
      });
      // HMR keeps mounted React components on their existing module instances,
      // so a change to a plain module such as `lib/document-open-perf.ts` can
      // leave the live client running the old functions while the benchmark
      // runs the new ones — the measurement then silently reports on code that
      // was never reloaded. This endpoint forces a full reload when the code
      // under measurement changes.
      server.middlewares.use("/__open-bench-reload", (_request, response) => {
        server.ws.send({ type: "full-reload" });
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ ok: true }));
      });
    },
  };
}

// KaTeX ships every font in three formats (woff2 / woff / ttf) so it can serve
// ancient browsers, but Flowix only targets modern Chromium via Tauri. Strip
// the woff and ttf fallback entries from `katex.min.css` so the bundler emits
// the woff2 variant only. Each font family goes from ~3 emitted assets down to
// one (~250 KB total instead of ~1 MB).
function modernFontWoff2Only(): Plugin {
  return {
    name: "flowix-modern-font-woff2-only",
    enforce: "pre",
    transform(code, id) {
      if (
        !id.includes("node_modules/katex/dist/katex.min.css")
        && !id.includes("node_modules/@fontsource/inter/")
      ) {
        return null;
      }
      const transformed = code
        .replace(
          /,\s*url\([^)]+\.woff\) format\(["']woff["']\)/g,
          "",
        )
        .replace(
          /,url\([^)]+\.ttf\) format\(["']truetype["']\)/g,
          "",
        );
      if (transformed === code) {
        return null;
      }
      return { code: transformed, map: null };
    },
  };
}

// Vite adds `crossorigin` to module scripts, modulepreload links and styles in
// production HTML. These resources are same-origin in a normal HTTP build,
// but a packaged Tauri app serves them through its asset protocol. WKWebView
// can complete the asset request while refusing to execute the module under
// the CORS fetch mode. Relative URLs already preserve same-origin behavior,
// so the attribute is unnecessary and breaks the packaged entrypoint.
function removePackagedCrossorigin(): Plugin {
  return {
    name: "flowix-remove-packaged-crossorigin",
    enforce: "post",
    transformIndexHtml(html) {
      return html.replace(/\s+crossorigin(?:="")?/g, "");
    },
  };
}

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(({ command }) => {
  return {
    // Packaged Tauri pages are served from an application protocol rather
    // than an HTTP origin. Keep every emitted asset URL relative in builds so
    // CSS, fonts, and lazy chunks resolve beside index.html in the installed
    // app. The dev server still needs an origin-root base for HMR.
    base: command === "build" ? "./" : "/",
    // 鍓嶇鍏ュ彛: app/flowix-web/ 浣滀负 Vite 鏍? 璁?index.html / entrypoints /
    // public 閮藉湪鍚屼竴鐩綍, 閬垮厤 Tauri / Vite 璺緞浜掔浉绌胯秺銆?
    root: frontendRoot,
    publicDir: resolve(frontendRoot, "public"),
    // PDF.js 的 CMap 是二进制 `.bcmap`。默认按 JS 解析会直接报语法错误；
    // 声明为资产后 `import.meta.glob(..., { query: '?inline' })` 才能把它编成
    // data URI，从而不依赖打包后 WKWebView 无法 fetch 的 asset: 协议。
    assetsInclude: ["**/*.bcmap"],
    // Module workers need ES output so lazy Shiki grammars and WASM can stay
    // in separate chunks instead of forcing every language into one bundle.
    worker: {
      format: "es",
    },
    build: {
      outDir: resolve(__dirname, ".build/web-dist"),
      emptyOutDir: true,
      // 属性图标 (assets/property-icons/<包>/<分类>/*.svg) 有上千张, 默认
      // assetsInlineLimit (4KB) 会把它们全部内联成 data URI 塞进 JS chunk
      // (164 张时就已经占 260KB)。这里对这批文件关掉内联, 让它们作为独立
      // 资源产出 —— picker 只渲染当前分类, 未展示的图标根本不会被请求。
      assetsInlineLimit: (filePath) => (
        filePath.includes("/assets/property-icons/") || filePath.includes("/assets/notebook-icons/") ? false : undefined
      ),
      // The bundle budget follows the desktop startup graph through this
      // manifest instead of looking only at index.html.
      manifest: true,
      rollupOptions: {
        input: resolve(frontendRoot, "index.html"),
        output: {
          // Keep dependencies of dynamic imports in their dynamic graph.
          // Without this, Rollup may absorb shared dependencies into an
          // explicit vendor chunk and turn optional Mermaid into an entry
          // modulepreload.
          onlyExplicitManualChunks: true,
          manualChunks(id) {
            // Language grammars use literal dynamic imports and intentionally
            // remain separate chunks. Grouping @shikijs/langs here would turn
            // one requested grammar back into the entire curated language set.
            //
            // Do not split @shikijs/themes into a manual chunk: the editor's
            // static startup graph imports the theme definitions, and Rollup
            // then emits a modulepreload for that supposedly optional chunk.
            // On packaged WKWebView/asset:// loads, a failed preload can block
            // the root entry before React removes the static app spinner.
            // 只锁 `shiki` 主包（产出就是 `shiki/dist/wasm.mjs` 那个 120 字节
            // 的桶），**不要**写成 `@shikijs/`：2026-12-08 实测，把 `@shikijs/*`
            // 也并进 `shiki-core` 会让 oniguruma wasm 从 worker 图被拉到主线程
            // 图，「编辑器首开」从 1,527,040 → 2,149,361 raw（+622KB / +41%），
            // 启动图不变。也就是说这里原来看起来像拼写错误的条件，实际是对的。
            if (id.includes("node_modules/shiki/")) {
              return "shiki-core";
            }
            // 重型 vendor: 每个 400-700KB, 单独命名避免被 Rollup 兜底合并。
            // mermaid 主包本身 (~600KB) + 各 diagram 子包 (c4/flow/gantt/...
            // 各 ~50KB) 合在一起会被 Rollup heuristic 拖成 2.5MB 兜底块。
            // 这里锁住 mermaid 主包, 让子包按各自依赖图独立。
            if (
              id.includes("node_modules/mermaid/dist/mermaid") ||
              id.includes("node_modules/mermaid/dist/mermaid.esm") ||
              id.includes("node_modules/mermaid/src/")
            ) {
              return "vendor-mermaid";
            }
            if (id.includes("node_modules/katex")) {
              return "vendor-katex";
            }
            // 属性图标表 (1414 张 svg 的 URL, ~500KB raw / ~148KB gzip) 是彻底的
            // 按需资源: 编辑器只在「文档真的有图标属性」或用户打开图标选择器时才取。
            // 不给它命名时 Rollup 会把它和预加载 helper 之类「编辑器确实需要的共享
            // 模块」合并成同一个 fallback 块, 于是打开任意一篇笔记都要整块下载。
            if (id.includes("/features/document/properties/property-icons.ts")) {
              return "property-icons";
            }
            // 图标表的「按需查询」入口也要一起命名。它自己不重，只有几十行
            // re-export，但它**是唯一静态引用 property-icons 的模块**：不锁住
            // 就会被 Rollup 和恰好被同一个 chunk 需要的 workspace 模块
            // （`open-by-target` 那一组）合并，于是任何静态 import 了那些 workspace
            // helper 的 chunk 都顺着这条共享边把 167KB 图标表拖进自己的闭包 ——
            // 表现为「编辑器首开」始终包含 property-icons，而源码里已经没有任何
            // 静态引用了。
            if (id.includes("/features/document/public/property-icon-options-api.ts")) {
              return "property-icons";
            }
          },
        },
      },
    },

    plugins: [react(), modernFontWoff2Only(), removePackagedCrossorigin(), openBenchReport()],
    resolve: {
      alias: {
        // 36 个 vendored tiptap 包（`package.json` 里的 `file:` 依赖）全部映射到
        // 仓库源码，包括 `@tiptap/pm/state` 这类子路径。只挑几个包手写会漏 ——
        // 之前 core / markdown 有映射、starter-kit 没有，于是 `import
        // '@tiptap/starter-kit'` 实际加载的是 `node_modules` 里那份上游 dist，
        // 仓库里的 `src` 改了不生效。规则与原因见 scripts/local-tiptap-aliases.mjs。
        ...createLocalTiptapAliases(__dirname),
        "@": frontendRoot,
        "@app": resolve(frontendRoot, "app"),
        "@features": resolve(frontendRoot, "features"),
        "@platform": resolve(frontendRoot, "platform"),
        "@shared": resolve(frontendRoot, "shared"),
        "@flowix-target-entry": resolve(frontendRoot, "entrypoints/desktop.tsx"),
      },
    },

    // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
    //
    // 1. prevent Vite from obscuring rust errors
    clearScreen: false,
    // 2. tauri expects a fixed port, fail if that port is not available
    server: {
      port: 1420,
      strictPort: true,
      host: host || false,
      hmr: host
        ? {
          protocol: "ws",
          host,
          port: 1421,
        }
        : undefined,
      watch: {
        // 3. tell Vite to ignore watching `backend` (relative to repo root)
        ignored: ["**/app/flowix-desktop/**", "**/app/flowix-core/**", "**/app/flowix-cli/**", "**/app/target/**"],
      },
    },
  };
});
