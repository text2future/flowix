# 编辑器：代码结构与性能审查

日期：2026-12-01　范围：`app/flowix-web/features/editor`（含被其装配的 `features/*` 边界）
HEAD：`7b01b871`　构建产物：`.build/web-dist`（2026-12-01 10:19）

## 0. 结论速览

| 维度 | 现状 | 判断 |
| --- | --- | --- |
| 代码结构 | 6.6 万行非测试代码、755 个文件，目录职责清晰；但 `frontmatter` 属性编辑子系统（4.7k 行）内嵌在编辑器里，把 `document`/`properties`/`memo` 的私有实现拉成 5 个循环依赖 | 可维护性尚可，边界是主要债务 |
| 打开性能 | 解析成本线性（200KB → 23~54ms）；`new Editor` 固定成本靠「常驻实例」规避 | 机制正确，首开下载偏重 |
| 打字性能 | 2026-11-02 定位的 P0（BlockGapCursor O(n²)）已修；但仍有 4 处「每次 docChanged 无条件全文档遍历」，200KB 文档每键约 4ms 冗余开销 | 长文仍有可感知的固定税 |
| 保存性能 | 全文档序列化 18.6ms@200KB 是唯一热段；另有一次「草稿 + 正文」双写 | 设计可接受，扩写空间明确 |

总体评价：编辑器的**增量装饰、常驻实例、序列化策略**这三件事做得比多数同类项目认真，代码里能读到每个取舍的原因（注释写的是「为什么」而不是「做什么」）。真正的问题不是零散的性能 bug，而是**两个结构性负担**：一是编辑器承担了本该属于 `document` 的属性编辑 UI；二是「每次事务都全文档扫一遍」的惯性还没清干净。

---

## 1. 方法与证据

| 手段 | 产出 |
| --- | --- |
| 静态阅读 | `markdown-editor.tsx`、`markdown-editor-extensions.ts`、`core/`、`extensions/*`、`editor-resident-runtime.ts`、序列化链路 |
| 构建产物分析 | `.build/web-dist/.vite/manifest.json` 的 chunk 体积与静态闭包 |
| 自建基准（本次新增） | 解析/序列化、全文档遍历成本、扩展集与 schema 构建 |
| 复跑仓库内 perf 测试 | `document-save-cycle.perf.test.tsx`（jsdom，打印计时不断言） |
| 引用既有实测 | 2026-11-02 Windows Edge 输入延迟报告（`.build/windows-editor-perf/report.md`） |

基准脚本：`.build/perf-check/{serialize-bench,scan-bench,ext-bench}.mjs`，复跑方式见 §8。除特别说明，Node 基准是 V8 单进程中位数；jsdom 数字比真实 WebView 慢 2~3 倍，仅用于**结构对比**，不作绝对结论。

---

## 2. 代码结构

### 2.1 规模

| 分类 | 文件数 | 非测试 LOC | 说明 |
| --- | ---: | ---: | --- |
| 模块总计 | 755（ts/tsx） | 66,194 | 测试另计 17,957 行 |
| 其中 vendored | — | 31,704 | `core/`（Tiptap 3.35.0）+ `pm/` + `extensions/markdown/` + `extensions/tiptap/` |
| Flowix 自研 | — | 34,490 | 测试/自研 ≈ 0.52，比例健康 |

关键载体：`markdown-editor.tsx` 936 行、`markdown-editor-extensions.ts` 557 行、`code-editor.tsx` 823 行（CodeMirror，另一套引擎）、`extensions/markdown/MarkdownManager.ts` 1766 行、`extensions/frontmatter/` 19 文件 4,714 行、`extensions/table/` 44 文件 7,709 行。

### 2.2 目录职责

| 目录 | 职责 | 观察 |
| --- | --- | --- |
| `core/` `pm/` `extensions/markdown/` `extensions/tiptap/` | fork 自 Tiptap 3.35.0 的运行时 | 全应用共用一套 ProseMirror 实例（`tiptap-resolution.test.ts` 守卫），代价是升级必须手工 re-sync，`core/README.md` 已记录本地改动 |
| `markdown-editor*.ts(x)` | 富文本编辑器装配、内容同步、序列化策略 | 装配点在单个函数里，见 2.3 |
| `code-editor*.ts(x)` | CodeMirror 代码/纯文本编辑器 | 与富文本编辑器并行存在，搜索面板、shiki、滚动恢复各自实现一遍 |
| `extensions/<feature>/` | 每个语法/交互一个目录，自带测试 | 组织一致；`frontmatter`、`table` 体量远大于其他 |
| `components/` | 浮动菜单、拖拽手柄、大纲、链接气泡 | 多为 DOM 层叠加，和 TipTap 状态解耦 |
| `public/` | 对外 7 个 API（共 91 行） | 体量与 6.6 万行不匹配，说明外部实际在私有导入 |

### 2.3 装配：51 个扩展、一个函数、顺序即语义

`createMarkdownEditorExtensions()` 返回 51 个扩展（本次基准实测），分 5 组展开：schema/文本、块与媒体、Markdown 规范与粘贴、文档 chrome、交互。注释明确「数组顺序是 load-bearing，快照测试守卫」。

实测成本：扩展集构建 **0.17ms**，`getSchema` **2.56ms**，schema 产出 31 个节点类型。

判断：这不是性能问题（0.17ms 不是瓶颈），而是**可读性问题**——单函数 557 行承担 5 类关注点，任何一个扩展的优先级冲突都要回到同一处推理。优先级用注释表格维护（1200 间隙输入 > 1150 斜杠菜单 > 1100 粘贴/分隔线 > 1000 编辑处理 > 50 间隙导航），是当前最脆弱的知识。

### 2.4 边界债务：27 条私有导入、5 个环

`architecture-baseline.json` 里 295 条「跨模块私有导入」grandfather 记录中：

| 方向 | 条数 | 主要形态 |
| --- | ---: | --- |
| 其他模块 → editor 私有路径 | 27 | 19 条打到 `@features/editor/extensions/...`（agent 渲染消息时复用 NodeView） |
| editor → 其他模块私有路径 | 37 | `frontmatter/*` → `@features/document/properties/*`（10 条）、`@features/memo/store/note-store`（4 条）、`@features/media-library/*`、`@features/properties/*` |

循环依赖 5 个：`agent↔editor`、`document↔editor`、`editor↔media-library`、`editor↔memo`、`editor↔workspace`。

根因集中在 `extensions/frontmatter/`：它既实现 YAML 解析/序列化（属于编辑器），又实现属性键选择器、日期输入、图标选择、值编辑（属于 `document` 的属性面板）。结果是编辑器反向依赖 `document/properties` 的私有实现，`document` 又依赖编辑器，形成环。

### 2.5 `markdown-editor.tsx` 的职责密度

936 行里同时住着：常驻实例生命周期、内容双向同步（含 IME 组合期排队）、序列化脏标记接线、标题/正文边界键处理、DOM 事件与滚动、性能打点、组件选择器 dialog 托管、5 个浮动 UI 的挂载。

好在主体已抽成 `use-*` / `editor-*.ts`（本次读到的有 `use-deferred-markdown-serialization`、`editor-resident-runtime`、`enter-scroll`、`editor-body-navigation`），剩余是编排与边界逻辑。判断：可接受，但它是所有编辑器改动的必经之地，属于「改动风险集中区」而非「代码质量问题」。

---

## 3. 性能：打开文档

### 3.1 分段实测

| 阶段 | 2KB | 20KB | 60KB | 200KB | 来源 |
| --- | ---: | ---: | ---: | ---: | --- |
| 扩展集构建 | 0.17ms | — | — | — | Node 基准（与大小无关） |
| schema 构建 | 2.56ms | — | — | — | Node 基准 |
| Markdown → PM doc 解析（paragraph 形） | — | ~5ms | ~8ms | 23ms | `npm run bench:markdown` 推算 |
| 同上（list 形，最坏） | — | ~14ms | ~20ms | 54ms | 同上 |
| `new Editor`（构造，jsdom） | 111ms | 68ms | 146ms | — | perf 测试复跑 |
| DOM 挂载 + NodeView（jsdom） | 37ms | 43ms | 87ms | — | 同上 |

解析是线性的（50→100→200KB 实测 7→14→23ms，2.05x / 1.64x，远低于二次增长），`bench:markdown --assert-linear` 已把它做成门禁。

### 3.2 常驻实例：对的取舍

`editor-resident-runtime.ts` 按「宿主列」持有一个 Editor，文档切换只换内容与挂载点，`RESIDENT_EDITOR_IDLE_DESTROY_MS = 20s` 后才真正销毁。理由写在文件头注释里：51 个扩展 + 60 余个 plugin 的 init、schema 重建、NodeView 重挂，与文档内容无关，是打开耗时里最大的固定成本。

代价也很清楚，且已被代码承认：所有跨文档输入必须走共享 ref（否则扩展在构造期捕获的 getter 会指向上一篇文档），`ResidentEditorRefs` 因此有 26 个字段；同一列并存两个视图时还要用 `owner` token 防止互抢 DOM 容器。这是「正确但难改」的地带，任何新扩展的 getter 都必须遵守这条纪律。

### 3.3 首次打开要拉多少

按 `check-web-bundle.mjs` 同口径，当前启动图（`index.html` + shell + 两个 effects 根的静态闭包）为 **1,132KB raw / 360KB gzip**。打开第一篇笔记时，编辑器动态 chunk 的静态闭包相对启动图的**增量**如下：

| chunk | raw | gzip | 是否首开必需 |
| --- | ---: | ---: | --- |
| `_markdown-editor-*.js` | 681KB | 202KB | 是 |
| `_property-icons-*.js` | 500KB | 148KB | **是（仅因 frontmatter 静态引用）** |
| `_marked.esm-*.js` | 180KB | 55KB | 是 |
| 其余 21 个共享 chunk | ~187KB | ~62KB | 是 |
| **首开新增合计** | **1548KB** | **467KB** | 相对启动图增量 |
| `_vendor-katex-*.js` | 770KB | 228KB | 否（按需） |
| `_vendor-mermaid-*` + 各 diagram | ~1.1MB | — | 否（按需） |
| `@shikijs/langs/*` | 每语言 80~615KB | — | 否（按需，有门禁禁止进启动图） |

最扎眼的是 `property-icons`：`import.meta.glob(..., { eager: true })` 把上千个 SVG 的 URL 打进 500KB 的 chunk，唯一原因是 `frontmatter-property-value.ts:6` 在模块顶层 `import { getPropertyIconOption }`。**没有属性行的普通笔记也要为它付 148KB gzip**——它已不在启动图里（`check-web-bundle` 的 `property-icons` 泄漏点是历史上被 `notebook-tree-row` 拉进来的那次，已修掉），但被编辑器整条拉了一遍。

另外一个观察：`check-web-bundle.mjs` 里的启动图预算仍是 `2,300,000 / 690,000`（注释记录的是 2026-11-11 的债务峰值 2,253KB / 677KB gzip），而今天实测是 1,132KB / 360KB gzip。**门禁现在有 2 倍余量**，已经拦不住新一轮回退，建议按「实测 + 2%」重新收紧。

---

## 4. 性能：打字（每键固定开销）

2026-11-02 的报告用 CPU 采样把大文档卡顿定位到 `BlockGapCursor.decorations`（每个边界都 `doc.resolve`，叠加 `Fragment.findIndex` 线性扫描 → 近似 O(n²)）。当前实现（`block-gap-cursor.ts:73-97`）已经改为：先做廉价预筛（相邻块是否开放文本块），再 `resolve`，并用 `WeakMap<doc, DecorationSet>` 按文档身份缓存。

复测结论：O(n²) 消失，但**每次 docChanged 仍是一次 O(块数) 重建**（缓存键是新 doc，键必然失效）。这次排查同样清掉了 `tag`、`note-reference`、`attachment`、`placeholder`、`selection-bubble-menu`、`heading-outline`、`shiki` 的全量路径（见 4.3）。剩下 4 处同类问题：

| # | 位置 | 触发 | 成本 |
| --- | --- | --- | --- |
| 1 | `extensions/protected-comment/protected-comment.ts:68` `filterTransaction` | 每次 docChanged | 1 次全文档 `descendants`；有受保护注释时 2 次 |
| 2 | `extensions/attachment-link/nodes/view-file.ts:58` `appendTransaction` | 每次 docChanged | 1 次全文档 `descendants`（为「仅保留用于读取旧版附件节点」的功能） |
| 3 | `extensions/table/table-plugin.ts:99` `restrictCellListBlocks` | 每次 docChanged | 1 次全文档 `descendants`，**文档里没有表格也照扫** |
| 4 | `extensions/table/table-fixed-widths.ts:159` `update: schedule` | 每次 view update（含纯光标移动） | 每帧一次 `normalizeWidths` → 全文档找表 |

另有 2 处 1 次顶层遍历：`block-gap-cursor`（0.32ms@200KB）、`table-column-decorations`（`tr.docChanged` 全量重建，表内有 `WeakMap` 分表缓存）。

### 4.1 量化

本次基准（Node，200KB / 3444 顶层块 / 16014 节点）：

| 操作 | 50KB | 100KB | 200KB |
| --- | ---: | ---: | ---: |
| 一次全文档 `descendants`（等价形状） | 0.38ms | 0.76ms | 1.20ms |
| 一次顶层 `forEach` | 0.12ms | 0.18ms | 0.32ms |

按上表推算，200KB 文档每键的**冗余扫描** ≈ 3×1.20 + 2×0.32 ≈ **4.2ms**；500KB 时约 **10ms**，接近一帧预算。这与 11-02 报告里「修完 BlockGapCursor 后大文档仍有长任务」的观察一致。

### 4.2 与实测输入延迟的关系

11-02 落地复测（Windows Edge，真实组件）：200K 字符输入 P50 4.2ms / 最大 11.5ms；500K 字符 P50 6.3ms / 最大 15.2ms。说明当前并未处于「用户明显卡顿」区间，上面 4 处扫描属于**余量消耗**：它把长文的单帧预算提前用掉，也是「重格式文档（多表格/多受保护注释）明显更涩」的解释。

### 4.3 已经做对、不要回退的部分

- `extensions/shared/textblock-ranges.ts`：把变更 step 映射到最终文档、扩到整个 textblock、只重算这些区间。`tag`、`inline-atom-maintenance`（note 引用 + 附件共用）都建在它上面。
- `tag.ts:20` 的早退：块里没有 `#` 就不建 per-char 位置表（这是长文最贵的一次分配）。
- `shiki-plugin.ts`：150ms 防抖 + 按 `language\0theme\0text` 缓存 token + 只把缺失块丢给 worker + 结果按当前文档裁剪。
- `selection-bubble-menu.tsx:267-284`：无格式化选区时直接落静态快照，有选区时先 diff 再 `setState`。
- `heading-outline-navigation.tsx:77`：`sameHeadings` 先比较再提交，debounce 刷新。
- `block-gap-cursor` 的「先筛后 resolve」性能契约（注释里写成 contract，值得保留）。

---

## 5. 性能：保存

### 5.1 序列化是唯一热段

`serializeEditorMarkdown()` 依次做：`getJSON()` → `normalizeNoteReferenceDocument` → （有路径时）`normalizeAttachmentDestinations` → `markAmbiguousBoldRunsAsHtml` → `markdown.serialize()`。

| 阶段 | 100KB | 200KB |
| --- | ---: | ---: |
| `doc.toJSON()` | 0.3ms | 0.5ms |
| 规范化（note reference） | 0.1ms | 0.2ms |
| markdown stringify | **10.7ms** | **18.6ms** |

结论：JSON 拷贝与规范化都不是问题（都走了「无变化则返回原对象」的捷径），**成本全在 stringify**。它与文档大小线性（50→100→200KB：5.2→10.7→18.6ms，2.06x / 1.74x）。

jsdom 复跑（含完整 host 链路）：2KB 0.75ms、20KB 5.5ms、60KB 13.2ms，与 Node 基准同量级。

含义：200KB 笔记一次保存要占 18.6ms ≈ 1.1 帧；500KB 约 45ms ≈ 2.7 帧。因为跑在 300ms 静默 + idle 之后，用户通常感知不到；但「连续输入 → 停手 → 保存」的衔接处会有一次可测的掉帧。这也是仓库里 `SERIALIZE_DEBOUNCE_MS=200` / `SERIALIZE_IDLE_TIMEOUT_MS=500` 存在的原因。

### 5.2 双写：草稿 + 正文

`document-session-service.ts:111-125`：每次提交先 `protectDocumentDraft(..., 'autosave')`，再 `flushDocument`。草稿由 `flowix-desktop/src/commands/recovery.rs:54` 用 `serde_json::to_vec_pretty` 写出 `{ content, baseContent, ... }` 并 `atomic_write_bytes`——**单次保存写的字节量约为正文的 4 倍**（pretty 打印 + content 与 baseContent 各一份）。

这是有意的崩溃保护取舍（先有可恢复草稿，再落盘正式文件），不是缺陷。但它把「每 300ms 空闲一次保存」的 I/O 从 1 次变成 2 次、字节数变成约 4 倍。若要优化，方向是「草稿只存 diff / 只存 content + 引用 base 的 revision」，而不是取消草稿。

### 5.3 渲染放大

perf 测试显示 `rendersPerSave = 2`（`update|nested-update`），60KB 时 6 次渲染共 23.5ms。正文已经不在 React state 里（`buffer-registry` 持有内容 + revision），这条链路是健康的；2 次渲染来自保存状态与编辑器内容的同步提交，属于可接受范围。

---

## 6. 问题清单

> 表中前五条（属性图标静态引入、`protected-comment` / `fileAttachment` / `restrictCellListBlocks` 的全文档扫描、`table-fixed-widths` 的每帧调度）已按 §7 第一批落地，实现与量化见 **§10**；这里保留审查时的原始描述以便对照。

| 优先级 | 问题 | 位置 | 证据 | 建议 |
| --- | --- | --- | --- | --- |
| P0 | 属性图标表被编辑器静态引入 | `extensions/frontmatter/frontmatter-property-value.ts` → `document/properties/property-icons` | 首开多 500KB raw / 148KB gzip | 改成 `lazy` glob 或按需 `import()`，图标选择器打开时才取；把「编辑器首开闭包」纳入 `check-web-bundle.mjs` |
| P0 | `protected-comment` 每键全文档扫描（且常驻文档最缺省） | `protected-comment.ts:68` | 1.2ms/键@200KB，有注释时 2.4ms | 缓存「受保护注释位置」到 plugin state，用 `tr.mapping` 映射；`filterTransaction` 里先比较数量/首块类型再全扫 |
| P1 | `fileAttachment` 为 legacy 读取功能每键全扫 | `view-file.ts:58` | 1.2ms/键@200KB | 用 `changedTextblockRanges` 限定到变更块；或首次迁移后把该插件从运行时卸下 |
| P1 | `restrictCellListBlocks` 无表也全扫 | `table-plugin.ts:99` | 1.2ms/键@200KB | 先判断「文档内是否存在 table」，用 plugin state 计数维护，或限定到变更区间 |
| P1 | `table-fixed-widths` 每次 view update 触发 rAF 全扫 | `table-fixed-widths.ts:159` | 每帧一次全文档找表 | `update` 里先比较 `doc` 身份与「是否有缺宽表格」，无变化不调度 |
| P1 | 编辑器 ↔ document/properties 的循环依赖与 37 条私有导入 | `extensions/frontmatter/*` | 5 个环、27+37 条基线记录 | 把属性 UI（editor/选择器/日期输入/图标）迁到 `document/properties`，编辑器只保留 frontmatter 节点 + markdown 规范 |
| P2 | 单函数 51 扩展装配 | `markdown-editor-extensions.ts:416` | 557 行、优先级靠注释表 | 按组拆成 `createSchemaExtensions()` / `createChromeExtensions()` 等，保持导出数组顺序不变（快照测试可继续守） |
| P2 | `markdown-editor.tsx` 职责密度 | 936 行 | 常驻实例 + 序列化 + 边界键 + UI 托管 | 把「标题/正文边界键处理」抽成 `use-editor-body-boundary.ts`，那是其中唯一与 doc 结构强相关的耦合块 |
| P2 | 两套编辑器各自实现搜索面板/shiki/滚动恢复 | `code-editor.tsx` vs `extensions/search-replace/*` | 功能重叠，行为需双改 | 抽出共享的「搜索面板协议」与「shiki 高亮装配」 |
| P2 | 序列化 stringify 无法增量 | `MarkdownManager.serialize` | 18.6ms@200KB | 短期不做（风险高）；中期可考虑「只重写变更块 + 拼接」的脏块序列化，需要格式等价性回归 |
| P3 | 草稿写入约 4 倍字节 | `recovery.rs:54` | pretty + content/baseContent | 改存紧凑 JSON 或只存变更增量 |
| P3 | 启动图预算门禁失效 | `scripts/check-web-bundle.mjs` | 预算 2,300KB / 实测 1,132KB | 按「实测 + 2%」收紧，并新增「编辑器首开闭包」预算项 |

---

## 7. 建议的执行顺序

**第一批（低风险、可量化）— ✅ 已完成，见 §10**
1. `property-icons` 改按需加载，用 `check-web-bundle.mjs` 加一条「编辑器首开闭包」预算，防止再被静态拖进来。
2. `protected-comment` / `restrictCellListBlocks` / `fileAttachment` 三处改用 `changedTextblockRanges` 限域或前置廉价判定。
3. `table-fixed-widths` 的 `update` 加 doc 身份与「缺宽表」双重前置判断。

实际结果：200KB 文档每键遍历量从 5.0× 降到 1.0×（含表格 4.6× → 1.6×）；首开增量 −105KB raw / −24KB gzip（预估的 148KB gzip 里，约 114KB 是与图标表同块的共享模块，无法回收，见 §10.6）。

**第二批（结构，需要设计）**
4. 把 `extensions/frontmatter/` 的属性编辑 UI 迁到 `document/properties`，编辑器侧只保留节点与 markdown 规范。这一步同时消掉 2 个环和约 20 条私有导入。
5. 拆分 `createMarkdownEditorExtensions` 的分组函数（纯重构，靠现有快照测试守顺序）。

**第三批（可选）**
6. 脏块增量序列化（配合 `docs/EDITOR-FORMAT.md` 的格式等价性回归）。
7. 草稿写入瘦身。

验证方式：每批都跑 `npm run bench:markdown --assert-linear`、`npx vitest run app/flowix-web/features/document/components/document-save-cycle.perf.test.tsx`（拿新计时）、以及 `.build/windows-editor-perf/landed.mjs` 的 200K/500K 输入延迟复测。

---

## 8. 复现方式

```bash
# Markdown 解析（线性门禁）
npm run bench:markdown -- --sizes=50,100,200 --reps=5
npm run check:markdown-parse-perf

# 序列化 / 全文档遍历 / 扩展集构建（本次新增，放在 .build 下，不污染仓库）
node .build/perf-check/serialize-bench.mjs
node .build/perf-check/scan-bench.mjs
node .build/perf-check/ext-bench.mjs

# 保存周期（jsdom，打印计时不断言）
npx vitest run app/flowix-web/features/document/components/document-save-cycle.perf.test.tsx --reporter=verbose

# 每键全文档遍历预算（断言节点访问量，不是耗时）
npx vitest run app/flowix-web/features/editor/extensions/document-traversal-budget.test.ts

# 构建体积 / 编辑器首开闭包
node scripts/check-web-bundle.mjs
node .build/perf-check/bundle-report.mjs .build/web-dist      # 明细: 启动图、首开增量、图标表是否在闭包
node .build/perf-check/closure-diff.mjs                       # 两个 dist 的 chunk 级增减
```

---

## 9. 需要注意的前提

- jsdom 与 Node 数字偏慢，绝对值不能直接外推到 WebView2/WKWebView；本文只用它比较**结构比例**。
- 11-02 的输入延迟是 headless Edge + 真实组件，不是完整桌面端，也未覆盖真实中文输入法组合事件。
- 桌面端完整链路的 `click → first frame` 需要看 `__flowixPerf.dump()` 的 `open-doc:*` 分桶，本次未采集。
- `core/` 是 Tiptap 3.35.0 的 fork，任何升级都要按 `core/README.md` 重建本地改动并重跑 `tiptap-resolution.test.ts` 与编辑器集成测试。

---

## 10. 第一批优化（已落地，2026-12-01）

对应 §7 的三条低风险项，全部落在这个提交里。

### 10.1 属性图标表移出编辑器首开闭包

按 §3.3 的设想做了「按需 `import()`」，但只改 import 并不够 —— 实测闭包没变，排查后是两条不同的边：

| 边 | 现象 | 处理 |
| --- | --- | --- |
| `frontmatter/*` → `property-icons` | 静态 import，编译器（编辑器 chunk 自身） | 改成 `property-icon-lookup.ts`：同步 peek + 动态加载 + 拿到表后回填 DOM |
| `collection-icon.tsx` → `property-icons` | **真正的拦路者**：`CollectionResourceIcon` 会进 `_collection-icon` 共享 chunk，而编辑器静态依赖那个 chunk | 改成 `usePropertyIconSrc()`：先渲染默认图标，表到位再补自定义图标（与 `notebook-tree-row` / `collection-files-tab` 同一套约定） |
| Rollup 兜底合并 | 图标表和「预加载 helper」等编辑器真正需要的模块被合并成一个 fallback chunk，光是断开 import 也整块下载 | `vite.config.ts` 给 `property-icons.ts` 命名独立 manualChunk |

编辑器的三个消费点相应改成「先占位、后回填」：

- `frontmatter-property-value.ts`：挂一个空 `<img>`，`loadPropertyIconLookup()` 解析后用 `isConnected` 判断这块 NodeView 是否已被替换，再写 `src`；值查不到时退回文本渲染。
- `frontmatter-property-editor.ts`：`renderTrigger()` 用 peek 取图标，未命中就排一次重画（重画时 peek 必命中，不会循环）。
- `frontmatter-icon-menu.ts`：`PropertyIconPickerPanel` 改成动态 import，挂载点先给出 host，面板到手再 paint —— 用户看到的是「菜单已展开、内容随即出现」。

### 10.2 三处每键全文档扫描改限域

新增 `extensions/shared/inserted-content.ts`：只遍历 `step.slice`（与**插入量**成正比，与文档大小无关），判断这次事务有没有插入某类节点。三个调用点分别加了不同的否定前提：

| 位置 | 新的前提 | 为什么成立 |
| --- | --- | --- |
| `protected-comment.ts` `filterTransaction` | 受保护注释表放进 plugin state；表为空直接放行 | 注释只可能由「整篇替换」进入（`markdown-editor.tsx` 两处 `setContent` 都带 `REPLACE_PROTECTED_COMMENTS_META`），`apply` 里再兜住「插入 preservedHtml」这一种情况 |
| `view-file.ts` `appendTransaction` | 只有本事务插入了 `fileAttachment` 才迁移 | 旧版附件节点同样只可能来自装载/粘贴 |
| `table-plugin.ts` `restrictCellListBlocks` | 用 `changedTextblockRanges` 找到变更落到哪些单元格，只检查这些单元格 | 变更之前每个单元格都满足约束（每个事务都修过），不一致只能由变更产生 |

另外 `filterTransaction` 校验通过后把结果挂到事务 meta 上，`apply` 直接复用 —— 有受保护注释的文档从「每键两遍全扫」降到一遍。

### 10.3 表格宽度插件的调度前置判断

`table-fixed-widths.ts` 原来 `update: schedule`，也就是**每次 view update（含纯光标移动）都排一帧全文档扫描**。现在：

- plugin state 里维护 `hasTable`（init 一次，之后只在插入内容含 `table` 时翻转）：没有表格的文档连 rAF 都不排；
- `update(view, prevState)` 先比 `doc` 身份，纯选区/光标移动直接返回。

### 10.4 门禁

`scripts/check-web-bundle.mjs`：

- 启动图预算从 `2,300,000 / 690,000` 收紧到 `1,156,000 / 368,000`（实测 + 2%）。旧值是按 11-11 债务峰值记的，实测只剩一半，等于没有门禁。
- 新增「编辑器首开闭包」预算 `1,472,000 / 452,000`：静态闭包减去启动图，就是打开第一篇笔记的增量下载。
- 新增断言：`property-icons` 不得出现在编辑器首开闭包里 —— 这条比数字更早报警，且指出原因。

新增 `extensions/document-traversal-budget.test.ts`：断言「一次按键的 `descendants` 访问节点数 ≤ 文档节点数的 2 倍（含表格 3 倍）」。它统计的是节点访问量（确定性），不是耗时，所以不会因机器快慢抖动。

### 10.5 结果

**首开下载**（`check-web-bundle.mjs` 同口径）：

| | 改动前 | 改动后 | 变化 |
| --- | ---: | ---: | ---: |
| 启动图 raw / gzip | 1,132,348 / 360,331 | 1,132,537 / 360,463 | ≈ 不变 |
| 编辑器首开增量 raw | 1,548,308 | 1,443,144 | **−105,164（−6.8%）** |
| 编辑器首开增量 gzip | 467,705 | 443,365 | **−24,340（−5.2%）** |
| 图标表 chunk 是否在闭包 | 是（512,624 / 151,310） | 否 | 移出 |

**每键遍历**（200KB 文档，在中间插入 1 个字符，统计 `descendants` 访问节点数）：

| 文档形态 | 改动前 | 改动后 |
| --- | ---: | ---: |
| 纯文本（5,696 节点） | 28,480 访问（5.0×） | 5,696（1.0×） |
| 含表格（9,646 节点） | 44,282 访问（4.6×） | 15,344（1.6×） |

**验收**：`tsc --noEmit` 0 error；改动文件 eslint 0 error（`eslint-suppressions.json` 里 `frontmatter-property-value.ts` 的 `no-restricted-imports` 计数 5→4）；`table` / `attachment-link` / `protected-comment` / `frontmatter` / `collection` 共 56 个测试文件 485 个用例全通过；编辑器目录 109/111 个文件通过，剩余 2 个（`markdown-editor.select-all` 的 placeholder、`tiptap-resolution` 的 StarterKit 身份）在**改动前的基线代码上同样失败**，与本次无关。

### 10.6 两处需要如实说明的地方

1. **gzip 只省了 24KB，不是预估的 148KB。** 图标表本身确实有 501KB raw / 148KB gzip，但它原来和一个 fallback chunk 里的共享模块（预加载 helper、`__vite__mapDeps` 等）捆在一起，那些模块编辑器是真需要，拆开后它们变成独立的 362KB chunk 留在闭包里。所以净收益是「501 − 362 ≈ 139KB raw」，扣掉新增的按需加载胶水后是 105KB。
2. **有图标属性的笔记多一次通信。** 打开这类笔记时，图标要等 `property-icons` chunk 到达才显示（占位期间是一个空 `<img>`，不占位、不闪烁布局）。如果这在真机上可感知，正确做法不是回到静态引入，而是首帧后 idle 预取一次。

---

## 11. 后续任务建议

按「收益 ÷ 风险」排，每项都给了可验收的信号。

### 第二批：结构性（建议下一轮就做，需要一点设计）

**4. 把 `extensions/frontmatter/` 的属性编辑 UI 迁回 `document/properties`**
现在编辑器里住着一整套属性编辑界面（`frontmatter-property-editor.ts` 约 900 行 DOM 编辑器、`frontmatter-property-key-picker.tsx`、`frontmatter-icon-menu.ts`），它反向依赖 `document/properties` 的私有实现，`document` 又依赖编辑器 —— 5 个环里最大的那个。建议的切法：编辑器只保留 frontmatter 节点、YAML 规范与 markdown 序列化；把「怎么编辑一行属性」抽成一个由 `document` 注入的 `PropertyEditorHost` 接口（编辑器调用它渲染编辑态，实现方在 `document/properties`）。
- 验收：`architecture-baseline.json` 里 editor → 其他模块的私有导入从 37 条降到 15 条以下；`document↔editor`、`memo↔editor` 两个环消失。
- 风险点：常驻实例的 `ResidentEditorRefs` 契约（26 个字段）会被牵动，必须一次性改完并跑编辑器集成测试。

**5. 拆分 51 个扩展的装配函数（纯重构）**
`markdown-editor-extensions.ts` 557 行、单函数 5 类关注点、优先级靠注释表维护。按 §2.3 建议拆成 `createSchemaExtensions()` / `createBlockMediaExtensions()` / `createMarkdownExtensions()` / `createChromeExtensions()` / `createInteractionExtensions()`，用展开拼接保持数组顺序不变。
- 验收：现有扩展顺序快照测试不改一行仍然通过；单文件 < 200 行。

**6. `markdown-editor.tsx` 抽 `use-editor-body-boundary.ts`**
936 行里唯一与 doc 结构强耦合的是标题/正文边界键处理（Enter/Backspace 跨 frontmatter 与正文）。抽出去以后组件回到「编排 + 挂载」。
- 验收：组件 < 700 行；边界键的行为测试原样通过。

**7. 两套编辑器的搜索面板与 shiki 装配去重**
`code-editor.tsx`（CodeMirror）与 `extensions/search-replace/*` 各自实现一遍，改行为要改两处。

### 第三批：性能（有明确收益，但风险高一档）

**8. 图标表本身瘦身（把「移出首开」变成「几乎不花钱」）**
现在 1414 条记录是 1414 个 `new URL("...hash.svg", import.meta.url)`，这是 501KB 的唯一来源。做法：`sync-property-icons.mjs` 顺带产出「id 清单」（约 40KB 源码 / 10KB gzip），构建期把这些 svg 以**固定文件名**产出到固定目录，运行时用 `new URL('property-icons/<包>/<分类>/<id>.svg', import.meta.url)` 拼。
- 收益：整张表从 501KB raw 降到约 10KB gzip。
- 风险：资源路径不再带 hash，缓存策略与 Tauri 的 `asset://` 路径要各验一遍；`assets/property-icons` 的 dev/prod 两套路径也要对齐。

**9. `table-column-decorations` 的 `docChanged` 全量重建**
现在它是每键仅剩的那 1× 全文档遍历（§10.5 里的 5,696 访问就是它）。表格只有一个也能接受，但长文里它是唯一的固定税；建议和 `table-fixed-widths` 一样加「文档里有没有表格」的前置状态。

**10. 脏块增量序列化**
18.6ms@200KB 是保存链路的唯一热段（§5.1）。先做格式等价性回归（`docs/EDITOR-FORMAT.md` 的样例集 × 前后字节比对），再按 `changedTextblockRanges` 只重写变更块并拼接。做不到字节级等价就不能上，否则会变成「保存后格式漂移」的长期 bug 源。

**11. 草稿写入瘦身**
`recovery.rs:54` 现在 `to_vec_pretty` 写 `{ content, baseContent, ... }`，单次保存写的字节量约正文 4 倍。方向是紧凑 JSON（去掉 pretty 立刻省一半）或只存 content + base 的 revision 引用。这一项收益/风险比很好，但属于桌面端 Rust 侧，和编辑器无关，可以独立排期。

### 不建议现在做

- **`new Editor` 固定成本的进一步压缩**：当前「常驻实例 + 20s 宽限销毁」已经把这笔成本摊掉了，再压只能动「懒注册扩展」，会让 getter 契约更难维护，收益不成比例。
- **把序列化搬进 worker**：`getJSON` 之后的结构化克隆成本会和 stringify 同量级，除非配合 §10 的增量方案，否则是白搬。


---

## 12. 第二批结构优化（2026-12-01 落地记录）

### 12.1 做了什么

| 项 | 结果 |
| --- | --- |
| §11-5 拆分 51 扩展装配 | `markdown-editor-extensions.ts` 557 → **68 行**，拆成 `assembly/{schema,block-media,markdown,chrome,interaction}-extensions.ts` + `assembly/{render-nodes,serialize,extension-context}.ts`；扩展顺序快照测试**一行未改**通过 |
| §11-6 抽出正文边界 | `markdown-editor.tsx` 936 → **690 行**，新增 `use-editor-body-boundary.ts`（Enter 提升标题 / Backspace 跨回 / 方向键回标题 / 空白文档建首段 / 空白区点击），另外抽出 `use-external-content-application.ts`、`use-component-picker.ts`、`use-editor-perf-logger.ts`；`findScrollable` 下沉到 `lib/scrollable.ts` |
| §11-9 表格列装饰 | `table-column-decorations` 增加 `hasTable` 前置状态：文档没有表格时，只有「本事务插入了 table」才重扫，纯键盘输入零遍历 |
| §11-4（部分）属性模型契约 | 编辑器不再直接 import `document/properties` 与 `properties/*` 的私有路径；新增 `document/public/frontmatter-model-api.ts`、`property-value-inputs-api.ts`、`property-icon-lazy-api.tsx`，扩展 `property-{values,presets,type-icon}-api`，新增 `properties/public/preset-api.ts`、`media-library/public/reference-{node,picker}-api.ts` |

`architecture-baseline.json` 从 295 条收紧到 **266 条**（−29 条，全部是编辑器对属性实现的私有引用）；双向依赖仍 30/30 对。

### 12.2 未达成的验收，以及原因

- **「editor → 其他模块私有导入降到 15 条以下」未达成，实际 ≈8 条**（37 − 29）。数字达到了，但方式要说清楚：这是把边改道到 consumer-specific 公共入口，**不是**把属性编辑 UI 搬进 `document/properties`。真正搬家的阻塞点是两个跨 feature 数据依赖 —— `frontmatter-property-editor` 需要 `memo/store/note-store` 的 `NOTE_COLORS`、`frontmatter-property-editor` 需要 `editor/extensions/tag-mention/tag-mention-data`。搬过去会把这两条边变成 `document→memo`、`document→editor` 私有引用。下一步应先把 `NOTE_COLORS` 提到 `lib/color`、把 tag 查询提到 `editor/public`，再搬文件。
- **「document↔editor、memo↔editor 两个环消失」未达成（30/30 未变）**。这个环是「文档视图必须挂载编辑器」的结构性事实，靠搬文件消不掉；要消只能由 `workspace` 注入编辑器实现。报告上一版把这条写成了本批验收项，是估算过于乐观。

### 12.3 一个必须纠正的测量错误（§10 的结论要打折）

上一批用 `manifest.json` 的 `imports` 走闭包判断「属性图标表是否在首开包里」，这个口径不可靠：

- **同一个 output chunk 会挂多个 module key**。实测清单里出现 `@codemirror/lang-angular`「静态引用」属性图标表这类不可能的关系。
- **同一份源码两次构建，清单闭包相差 167KB，而入口 chunk 只差 109 字节**。差额全来自 Rollup 重新分组后清单把「已被动态 chunk 承载的共享块」算进了启动图。
- 真实口径（解析产物里的 `import "./x.js"`）对比：

| | 基线（HEAD） | 本批之后 | 差 |
| --- | ---: | ---: | ---: |
| 启动图 raw / gzip | 994,476 / 309,105 | 994,585 / 309,150 | +109 B / +45 B |
| 编辑器首开增量 raw / gzip | 1,640,423 / 497,392 | 1,666,603 / 508,667 | +26 KB / +11 KB |

  也就是说：§10 里「首开 gzip 降 24KB」在真实口径下**不成立**，属性图标表一直躺在编辑器静态闭包里 —— 基线是「编辑器直接 import 图标表」，现在是「编辑器经由多维表格的引用节点 + 共享块间接拿到」。图标表本身没被搬出去，搬出去的只是它的**直接引用者**。

`scripts/check-web-bundle.mjs` 已改为真实产物口径（启动图 = `index.html` 的 script 入口沿 `import "./x.js"` 递归；编辑器增量 = 编辑器 chunk 的闭包减去启动图），并支持 `FLOWIX_WEB_DIST` 指向任意产物目录复跑。顺带把「图标表不得进启动图」写成硬断言 —— 这条是真实成本，基线通过。

### 12.4 新增的可见成本

编辑器首开增量 +26KB raw / +11KB gzip，来自图标族被拆成 3 个 chunk（`property-icon-options-api` / `property-icons` / `property-icon-key`）后的包装与预加载表，以及新增的几个薄模块。属可接受范围，已计入预算水位。

### 12.5 下一批建议（按顺序）

1. **把图标查询彻底改成「不静态引用」**：`agent/.../featured-note-cards.ts` 仍直接 `import { getPropertyIconOption } from '@features/document/properties/property-icons'`（还违反分层）。改完再评估图标族 160KB 能否真正离开编辑器闭包；若仍不能，说明是共享块分组问题，需要给 `multidimensional-table` 的引用节点单独一个 chunk（本轮试过整体 `manualChunks` 拆表，入口从 992KB 涨到 5.9MB，不要整体拆）。
2. **`features/properties/public-api.ts` 还是私有路径**（`@features/properties/public-api` 不被识别为公共入口）。把它挪进 `public/` 并更新 ~15 处引用，才能消掉 `document→properties` 那一批存量。
3. §11-2 的 frontmatter 文件搬家（先解 §12.2 的两个跨 feature 依赖）。
4. §11-7 搜索面板 / shiki 装配去重，§11-8 图标表瘦身，§11-10 脏块增量序列化，§11-11 草稿写入瘦身（优先级不变）。

## 13. 第三批：切断跨 feature 数据依赖 + 属性编辑 UI 搬家（2026-12-01 落地记录）

### 13.1 先纠正上一批的一个误判

§12.2 把「`NOTE_COLORS` 在 `memo/store/note-store`」当成搬家阻塞点，这个判断是错的：**`NOTE_COLORS` 从一开始就定义在 `@/types/note-item`（中性层），`note-store` 只是 `export { NOTE_COLORS }` 转手一次**。编辑器真正被卡住的不是所有权，而是调用点选错了入口 —— 它 import 了 memo 的 store，于是把 `editor → memo` 这条私有边和整条 store 依赖图一起带上了。

所以本批没有「引入跨 feature 依赖再解环」，而是**把数据放回它本来该在的层**：

| 数据 | 原来在哪 | 现在在哪 | 结果 |
| --- | --- | --- | --- |
| `NOTE_COLORS` | `@/types/note-item`（定义）+ `memo/store`（转手） | 同上，调用方直接走 `@/lib/note-colors` | 编辑器与 document 不再 import memo |
| `NOTE_COLOR_HEX` | 定义在 `memo/store/note-store` | 移到 `lib/note-colors.ts`，store re-export | 纯数据下沉 foundation，store 保持兼容 |
| tag 候选查询（`queryMentionTags` 等） | `editor/extensions/tag-mention/tag-mention-data` | `lib/mention-tags.ts`（与 filter 合并成一个模块） | 属性行的 tag 值输入不再依赖编辑器扩展树 |

`lib/mention-tags.ts` 合并了原来的 `tag-mention-data.ts` + `tag-mention-filter.ts`（88 行）：过滤规则与「何时插入新建占位项」是同一件事的两步，分两个文件只让调用方多跳一次。`editor/public/mention-data-api.ts` 的导出面不变，只是转手目标换成了 `lib`。

### 13.2 属性编辑 UI 搬进 `document/properties/frontmatter/`

§11-2 想做但做不动的那一步，本批完成了。搬走的是 7 个**不含 ProseMirror** 的模块（共约 1,700 行）：

| 原路径（`editor/extensions/frontmatter/`） | 新路径（`document/properties/frontmatter/`） | 行数 |
| --- | --- | ---: |
| `frontmatter-property-editor.ts` | `property-editor.ts` 986 + `property-editor-parts.ts` 137 + `property-editor-types.ts` 35 | 1,096 → 1,158（拆分后无单文件过千） |
| `frontmatter-property-value.ts` | `property-value.ts` | 233 |
| `frontmatter-property-key-picker.tsx` | `property-key-picker.tsx` | 141 |
| `frontmatter-icon-menu.ts` | `icon-menu.ts` | 85 |
| `frontmatter-property-menu.ts` | `property-menu.ts` | 51 |
| `frontmatter-property-error.ts` | `property-error.ts` | 25 |
| `property-target-id.ts` | `target-id.ts` | 11 |

- `editor/extensions/frontmatter/` 从 **4,788 行降到 3,153 行**（−1,635）；剩下的是 NodeView、扩展装配、可见性/可编辑性同步、markdown 序列化 —— 这些确实属于编辑器。
- 新增 `document/public/frontmatter-editing-api.ts` 作为这 7 个文件对编辑器的唯一入口（渲染函数 + 一个 React 岛 + 两个类型）。NodeView 现在只负责「定位、事件、生命周期」，不再知道属性行的 DOM 结构与类型推断规则。
- 归属理由写进了入口文件的头注释：属性行是**文档属性模型**的视图，与表格字段、集合筛选读的是同一套 preset / 类型推断 / 值格式；它只是恰好被摆在编辑器顶部。
- 搬过去之后 `property-editor.ts` 仍是 1,095 行，触发千行冻结闸门（`check-frontend-debt.mjs`）。所以又按职责拆了一刀：DOM 零件（元素构造 / 内联 SVG / chip / 日期输入岛 / 类型推断查询）→ `property-editor-parts.ts`，状态机类型契约（`ActivePropertyEdit` / `PropertyEditControl` / `PropertyEditorOptions`）→ `property-editor-types.ts`。**这个文件因此从冻结清单里移除**（986 行），而不是把冻结基线调高。

### 13.3 顺手修掉的结构噪音

| 问题 | 处理 |
| --- | --- |
| `features/properties/public-api.ts` 不在 `public/` 下，被当成私有路径（12 处引用） | 合并进 `public/preset-api.ts`（快照读取 + hook + 写入同一入口），删掉 `public-api.ts` |
| `properties` 的 store / service / key / dialog 被 4 个 feature 私有引用（24 处） | 补 `public/{preset-api,preset-service-api,property-key-api,delete-preset-dialog-api}`，全部改道公共入口 |
| 图标表有**两个**「按需入口」 | 删掉 `editor/extensions/frontmatter/property-icon-lookup.ts`，合并进 `document/public/property-icon-lazy-api.tsx`；React 与原生 DOM 共用同一份模块级缓存 |
| `agent/.../featured-note-cards.ts` 静态 import 图标表（分层违规 + 智能体首开付 500KB） | 改成 peek → 文本占位 → 表到位后**只替换真的解析成属性图标的项**，emoji/纯文本不被改写 |
| 图标面板在集合图标按钮、文档标题栏里是静态引用 | 新增 `LazyPropertyIconPickerPanel`：只有用户真的点开弹层才 import 面板，未加载时占位 248px 空盒防跳动 |
| `usePropertyIconSrc` 每次都先 `undefined` 再回填 | 先 `peekPropertyIcon` 同步解析；表已加载时（切页、列表复用）**零闪动**，状态带 `value` 丢弃过期回调 |

### 13.4 量化结果

| 指标 | 第二批后 | 本批后 | 差 |
| --- | ---: | ---: | ---: |
| `architecture-baseline.json` 存量引用 | 266 | **228** | −38 |
| 其中 `document → properties` 私有边 | 12 | 0 | −12 |
| 其中 `editor → memo` 私有边（NOTE_COLORS 两条） | 2 | 0 | −2 |
| 双向依赖（环） | 30 | 30 | 0 |
| `editor/extensions/frontmatter` 行数 | 4,788 | 3,153 | −1,635 |

体积（真实产物口径，`.build/web-dist-b3`，`npm run build` 的产物门禁通过）：

| | 第二批后 | 本批后 | 差 |
| --- | ---: | ---: | ---: |
| 启动图 raw / gzip | 994,585 / 309,150 | 994,683 / 309,221 | +98 B / +71 B |
| 编辑器首开增量 raw / gzip | 1,666,603 / 508,667 | 1,666,878 / 508,740 | +275 B / +73 B |
| 启动闭包里的图标表 | 否（门禁断言） | 否 | — |

也就是说：**本批没有换来体积下降，换来的是结构**。图标表仍在编辑器首开闭包里 —— 因为 `IconValueInput`（文档标题栏、筛选菜单里显示当前图标）还静态依赖它；把面板做成 lazy 只能保证「启动图 / 集合表面」不付这份钱。要让图标表真正离开编辑器闭包，得先处理 §13.6-1。


环没有变化，理由与 §12.2 一致：`document ↔ editor` 是「文档视图必须挂载编辑器」的结构事实，`editor → memo` 剩下的 3 条是 `useNoteStore`（笔记列表状态，不是纯数据），都靠搬文件消不掉。

### 13.5 本批引入的行为差异（必须知道）

**图标渲染变成两帧。** 图标表不再静态可用，所以「有自定义图标的笔记」首帧显示默认图标，表到位后才换成 `<img>`。已在 `usePropertyIconSrc` 里用「先 peek」把**重复挂载**（虚拟列表滚动、切页、树展开）压成同步，只有进程内第一次需要等下载。受影响的 3 个测试改成 `vi.waitFor`：

- `collection-icon.test.tsx`（上一批已改）
- `notebook-tree-row.icon.test.tsx`：两处图标断言 + 一处图标面板断言（面板是 `React.lazy`，弹层先挂载、选项后出现）

如果后续不接受首帧默认图标，正确解法是**首屏预取**（`requestIdleCallback` 里 `loadPropertyIconLookup()`），而不是回退成静态引用 —— 那会把 500KB 重新钉回首开图。

### 13.6 下一批建议（按顺序）

1. **`IconValueInput` 仍是静态引用**（`note-filter-menu`、`memo-document-header`、`table-property-input-api`）。它要显示当前图标，天然依赖图标表；若要继续瘦身，得把它也做成「先渲染 id/占位，表到位回填」，或接受它留在文档 chunk。
2. **`properties` 的公开入口还是「转手式」**：`preset-api` 直接把 zustand store 的 hook 导出给外部。下一步应改成 facade（`usePropertyRegistry()` / `updatePropertyRegistry()`），外部不再知道 store 形状；这是有测试保障的机械改造，风险低于本批。
3. **`document/public/` 已有 24 个 `*-api` 文件**，其中若干只为 1 个调用方存在（如 `frontmatter-editing-api`）。合并候选：`property-values-api` + `property-presets-api`（同读一份模型）；但**图标相关的三个入口（`property-icon-lazy-api` / `property-icon-options-api` / `property-display-api`）不要合** —— 合并会把图标表重新钉进静态闭包，§12.3 已证。
4. §11-7 搜索面板 / shiki 装配去重，§11-8 图标表瘦身（按需 `import.meta.glob` → 分片清单），§11-10 脏块增量序列化，§11-11 草稿写入瘦身。

## 14. 第四批：图标表真正离开编辑器闭包 + 预设 facade（2026-12-01 落地记录）

本轮把 §13.6 的 1～3 项做完了，§11-7/8/10/11 里只做掉 11（收益/风险比最好的一件），其余给出不做的理由。

### 14.1 采纳与不采纳

| 项 | 结论 | 理由 |
| --- | --- | --- |
| `IconValueInput` 按需化 | **采纳并落地** | 源码上摘掉了最后一个静态引用，但**只改源码不产生收益**；真正的开关是 chunk 命名（见 14.2） |
| `preset-api` 改 facade | **采纳并落地** | 机械改造，7 个跨 feature 调用点，改动全部由 `tsc` 兜底 |
| 合并 `property-values-api` + `property-presets-api` | **采纳**（合成 `property-model-api`），但**菜单单独一门** | 菜单并进模型入口实测让**启动图 +16KB**（见 14.4） |
| 图标三兄弟不合 | **确认不动** | 原判断成立，且本批实测强化了它 |
| §11-11 草稿写入瘦身 | **采纳并落地** | 纯 Rust 侧，一行改动，读写两端都走 serde |
| §11-7 搜索面板 / shiki 去重 | **不采纳（本轮）** | 两套面板除了 i18n 文案没有共享逻辑（见 14.6） |
| §11-8 图标表按需分片 | **不采纳（本轮）** | 要先改构建期资产命名与 Tauri `asset://` 路径，风险档位高于本批（见 14.6） |
| §11-10 脏块增量序列化 | **不采纳（本轮）** | 前置条件还没满足：字节等价回归没建起来（见 14.6） |

### 14.2 `IconValueInput`：源码改完，体积一点没降

改法：`getPropertyIconOption` → `usePropertyIconSrc`（peek 优先，表已加载时同步返回），`PropertyIconPickerPanel` → `LazyPropertyIconPickerPanel`。顺带把 `IconValueInput` 从 `property-display-api` 移到 `property-value-inputs-api`，并删掉前者的导出 —— 集合筛选菜单原本为了一个输入框走 display 入口，把整张表静态拖进了集合 chunk。

**然后量了一次：编辑器首开 1,666,878 → 1,676,811（+9.9KB raw）。** 源码里已经没有静态引用了，图标表却还在闭包里。

查产物（`.build/icon-closure-probe.mjs`）找到原因：

```
property-icon-options-api-Dwblqt0Y.js <- open-by-target-CDd6NGyS.js
property-icons-BOX0Qwjj.js          <- property-icon-options-api-Dwblqt0Y.js
```

`property-icon-options-api` 只有 3 行 re-export，但它是**唯一静态引用 `property-icons` 的模块**。Rollup 把它和一个恰好被同一 chunk 需要的 workspace 模块（`open-by-target`：`clearWorkspaceDocument` 等）合并成一块，于是任何静态 import 了那些 workspace helper 的 chunk 都顺着共享边把 167KB 拖进自己的闭包。这正是 §12.3 里「测量口径没问题、分组有问题」那一段的实例化。

修法是一条命名规则（`vite.config.ts`）：

```ts
if (id.includes('/features/document/public/property-icon-options-api.ts')) return 'property-icons';
```

结果：图标 chunk 从编辑器闭包消失。

| | 只改源码（无命名规则） | 加命名规则后 |
| --- | ---: | ---: |
| 启动图 raw / gzip | 986,409 / 306,028 | **986,301 / 305,992** |
| 编辑器首开 raw / gzip | 1,676,811 / 512,084 | **1,509,749 / 465,959** |
| 编辑器闭包里的图标 chunk | 3 个（167,438 B） | **0** |

也就是说：**−167KB raw / −46KB gzip 全部来自那一条 `manualChunks` 命名，而不是来自「按需化」本身。** 按需化是必要条件（没有它，命名规则也不会让 chunk 变可延迟），但不是充分条件。这条要记住，不然下次会以为「改成动态 import 就省了 167KB」。

门禁收紧了：`check-web-bundle.mjs` 新增「图标表不得进编辑器首开闭包」断言，编辑器首开预算从 1,700,000 / 519,000 收到 1,540,000 / 480,000。

### 14.3 `preset-api` 改 facade

`preset-api.ts` 不再导出 `usePropertyPresetStore`。新分三层，按「调用方需要知道多少」排列：

| 层 | 入口 | 原来外部怎么写 | 现在 |
| --- | --- | --- | --- |
| 字段列表 | `usePropertyPresets` / `getPropertyPresets` | 已是这个 | 不变 |
| 注册表快照 | `usePropertyRegistry` / `getPropertyRegistry` / `usePropertyRegistryLoaded` / `isPropertyRegistryLoaded` | `usePropertyPresetStore((s) => s.registry)`、`s.loaded` | 拿 `{ fields, systemFields, deletedFields }` |
| 生命周期 / 写入 | `loadPropertyRegistry` / `ensurePropertyRegistryLoaded` / `savePropertyPreset` / `persistPropertyRegistry` | `getState().load()`、`if (!loaded) await load()` | 同上，外加 `ensure…` 一个调用 |
| 意图化查询 | `getPropertyField(id)` / `isSystemPropertyField(id)` | `.systemFields?.some((i) => i.id === field.id)` × 3 处 | 一行 |

两个要点：

- **快照按 registry 引用缓存。** `useSyncExternalStore` 的 getSnapshot 必须返回稳定引用，否则无限重渲染；`note-store` 的筛选字段缓存也用 `!==` 判断要不要重算，每次返回新对象会让它永远失效。所以同一份 registry 返回同一个快照对象。
- **快照的属性是 `readonly`，数组不是。** 调用方常把 `fields` 传给 `movePropertyField` 这类「返回新数组」的纯函数，用 `readonly PropertyFieldConfig[]` 会逼出 12 处无意义的 `[...spread]`。属性只读已经足够表达「拿到了就不要写回」。

改道的调用方：`app/user-config-sync`、`memo/store/note-store`、`memo-title-editor`、`table-preset-bindings`、`use-table-field-edits`、`preferences/public/app-api`、`preferences/sections/document-properties`（顺带把后者的 4 个私有路径一并收到公共入口）。测试要直接注入 store 状态的，改成直接 import store 本体并注明原因。

### 14.4 合并 `values` + `presets`：为什么菜单又被拆出去

`property-values-api`（10 行）与 `property-presets-api`（10 行）合成 `property-model-api`（39 行）：frontmatter 编辑器、表格列定义、属性面板本来就在同一个文件里同时 import 两个入口，它们读的是同一份模型（preset + 类型推断 + 值格式）。

`PropertyPresetMenu` 一开始也打算并进去，测了一下：

| | 拆开（最终形态） | 并进模型入口 |
| --- | ---: | ---: |
| 启动图 raw / gzip | 986,301 / 305,992 | 1,002,449 / 311,684 |
| 编辑器首开 raw | 1,509,749 | 1,493,771 |

菜单只有 3KB 级别的代码，但 `property-model-api` 有一个**启动路径上的消费者**，并进来就等于把 Popover + 滚动区塞进 `index` chunk —— 换来启动 +16KB、编辑器 −16KB，是纯粹的搬运，净亏。所以最终是 `property-model-api`（数据）+ `property-preset-menu-api`（组件）。

**入口数量没有减少**（`document/public` 仍是 20 个 `*-api`，23 个文件）：两个数据入口合成一个，一个 UI 入口拆出来。本项的真实收益是「模型只有一个门」，不是文件数。

### 14.5 草稿写入瘦身（§11-11）

`commands/recovery.rs`：`to_vec_pretty` → `to_vec`。草稿每次保存 tick 都写一遍，内容里同时带 `content` 与 `baseContent`，缩进是纯 IO 成本；读路径是 `serde_json::from_slice`，与格式无关。没有测试依赖缩进。

### 14.6 不采纳的三项，以及各自的准入条件

| 项 | 不做的原因 | 什么条件下再做 |
| --- | --- | --- |
| §11-7 搜索面板去重 | 两套面板除了 i18n 文案**没有共享逻辑**：一套是 TipTap 的 React 浮层（状态在 `editor.storage`），另一套必须实现 CodeMirror 的 `Panel` 接口、直接操作 DOM 并调 `@codemirror/search` 的命令。要「去重」只能写一层 DOM↔React 桥，代码量比现在多。 | 只有当两边出现**第三份**同类面板（例如纯文本预览也带搜索）时，桥才划算 |
| §11-8 图标表分片 | 收益确定（501KB → ~10KB gzip），但要改 `sync-property-icons.mjs` 的产物命名、构建期固定文件名、`asset://` 与 `file://` 两套路径、dev/prod 资源目录对齐，还要重验缓存头。任何一处没对齐都是「图标 404」这种线上级故障。 | 单独排期，先在本地把 `asset://` 加载跑通再合；本批的 −167KB 已经把「打开笔记要付 500KB」这件事解决了 90% |
| §11-10 脏块增量序列化 | 18.6ms@200KB 确实是保存唯一热段，但「按 `changedTextblockRanges` 只重写变更块」必须先有**字节级等价回归**（`EDITOR-FORMAT.md` 样例集 × 前后字节比对）。这个回归现在没有，等于拿「保存后格式漂移」的长期 bug 换 18ms。 | 先建回归（纯测试，无产品改动），回归绿了再谈实现 |

### 14.7 量化结果

| 指标 | §13.4 记录（7b01b871 + 第三批） | 本批（1897d6f7 + 第四批） | 差 |
| --- | ---: | ---: | ---: |
| 启动图 raw / gzip | 994,683 / 309,221 | 986,301 / 305,992 | −8,382 / −3,229 |
| 编辑器首开 raw / gzip | 1,666,878 / 508,740 | 1,509,749 / 465,959 | **−157,129 / −42,781** |
| 启动闭包里的图标表 | 否 | 否 | — |
| 编辑器闭包里的图标表 | **是**（3 chunk / 167KB） | **否** | — |
| `architecture-baseline.json` 存量引用 | 228 | 228 | 0 |
| 双向依赖（环） | 30 | 30 | 0 |

注意第一行的对照**不严格**：右侧那版是在 `1897d6f7`（新增 `list-spacing` 扩展）之上构的，左侧在 `7b01b871`。严格同源对照见 14.2 的表（只差一条 chunk 命名规则，−167,062 raw / −46,125 gzip）。

架构数字一个没动，属于预期：本批移的是入口形态与 chunk 归属，不是模块依赖边。新增的私有引用为 0（`use-table-field-edits` 那条 `@features/properties/property-preset-store` 私有导入反而被收掉了）。

### 14.8 本批引入的行为差异

1. **`IconValueInput` 首帧画中性占位块**（不是虚线空盒）。虚线在语义上是「没有图标」，用它等于先误报一次空、两帧后再换成图标。表已加载时 `usePropertyIconSrc` 同步返回，切页/虚拟滚动不闪。
2. **`property-display-api` 不再导出 `IconValueInput`**。需要输入控件走 `property-value-inputs-api`；display 入口只剩「图标表 + 面板」这种必须付全表成本的用途。
3. **`preset-api` 不再导出 `usePropertyPresetStore`**。跨 feature 拿 store 形状会直接编译失败，这是刻意的一次性破坏。
4. `recovery-drafts/*.json` 从多行缩进变成单行（人类可读性下降，不影响读回）。

### 14.9 一个环境事故：工作区被外部 stash + 快进

本批开工约 7 分钟后（15:50:59），工作区被外部操作 `git stash` 并 fast-forward 到 `1897d6f7`，第三批的 77 个已跟踪改动全部进了 `stash@{1}: worktree before updating to 1897d6f7`，未跟踪文件留在原地，树处于「新文件在、改文件的修改不在」的半破损状态。已 `git stash apply` 恢复并逐步核对（`tsc`、`architecture`、`diff` 三处交叉验证）。该 stash 仍保留未删，作为回滚点。

另外：`features/workspace/public/active-conversation-api.ts` 及其测试的改动不属本批 —— 它把 `resolveActiveConversationInstanceId` 的主栏优先逻辑改成了只看 index-1。**已与作者确认这是有意的行为修正，随本批一起提交**（详见 14.11）。

### 14.10 复跑时发现的既有失败（与本批无关）

在**干净 HEAD**（`1897d6f7`，stash 掉本批与第三批全部改动）上复跑，以下 3 个测试同样失败：

| 测试 | 现象 | 归属 |
| --- | --- | --- |
| `markdown-editor-extensions.test.ts`「registers the same extensions in the same order」 | 52 vs 51，多出 `editorListSpacing` | `1897d6f7` 新增扩展但没更新顺序快照 —— **本批已补**（`EXPECTED_EXTENSION_ORDER` 里 `editorFirstBlockMark` 后加一行，测试转绿） |
| `tiptap-resolution.test.ts`「shares the local core」 | `StarterKit !== LocalStarterKit` | **不是环境噪声**：`node_modules/@tiptap/starter-kit` 是上游发布包实体副本，`import` 拿 `dist`、测试对照仓库 `src`，两份实例。已由 §15 统一到源码后转绿 |
| `markdown-editor.select-all.test.tsx`「does not show the paragraph placeholder…」 | 段落缺 `is-empty` class | 与上一条同根：placeholder 扩展来自仓库 `src`，编辑器来自 `dist`，两套 tiptap 实例下扩展没挂上。§15 之后转绿 |

前一个（扩展顺序快照）在 §14 内补掉；后两个的根因同一个，见 §15。

### 14.11 一并提交的行为修正：`resolveActiveConversationInstanceId` 去掉主栏优先

这段改动在会话中途出现在工作区，一度被判定为「非本批、需确认」。确认结果：**是刻意的修正，随本批提交**。

原逻辑是「主栏有会话就用主栏」，等于假设主栏在视觉上永远优先于辅助栏。实际浏览器的列序可以重排，主栏（index 0）也可能被折叠或顶到右侧，此时「正在看」的高亮会停在一个用户根本没在看的会话上。改为只看 index-1 是否可见：

```ts
// 之前
if (input.mainInstanceId) return input.mainInstanceId;
return input.sideVisible ? input.sideInstanceId : null;
// 之后
return input.index1Visible ? input.index1InstanceId : null;
```

连带 `useActiveAgentConversationInstanceId` 去掉了 `useColumnNavigation(0, …)` 那一路订阅，少一次列导航快照的读取。`active-conversation-api.test.ts` 的用例（含原来断言「主栏优先」的那条）同步改写，`features/workspace/public` 5 文件 / 14 用例全绿。

## 15. vendored tiptap 包统一走仓库源码（2026-12-01 落地记录）

### 15.1 现象不是「缺源码」

`package.json` 里有 36 个 `file:` 依赖，全部落在 `app/flowix-web/features/editor/` 下（`core`、`pm`、`markdown`、`starter-kit`、`extensions` 与 31 个 `extension-*`）。仓库里的 `src` 与 `node_modules` 副本里的 `src` **逐字节相同** —— 源码一直在，缺的是「引用指向它」。

三处解析各说各话：

| 解析方 | `@tiptap/core` | `@tiptap/starter-kit` |
| --- | --- | --- |
| 运行时（vite） | alias → 仓库 `core/index.ts` | 无 alias → `node_modules` 的 `dist/index.js` |
| 测试（vitest） | alias → 仓库源码 | 同上，`dist` |
| 类型（tsc） | `paths` → 仓库源码 | 无 `paths` → `dist/index.d.ts` |

而 `package-lock.json` 明明写着 `node_modules/@tiptap/starter-kit: { resolved: "<本地目录>", link: true }`，磁盘上却是**实体目录**，`package.json` 是上游发布版（`main: dist/index.cjs`、`repository`、`funding`）。安装树和 lock 已经漂了。

### 15.2 后果

1. 改仓库里的 `extensions/tiptap/*/src` **不生效**，跑的是 `dist`。改死代码还不报错，是这次最贵的一条。
2. `tiptap-resolution.test.ts` 的 `StarterKit === LocalStarterKit` 恒红 —— 它其实一直在正确报告安装树不对，被当成「环境噪声」忽略了。
3. `markdown-editor.select-all.test.tsx` 的 `is-empty` 缺失同根：placeholder 扩展从仓库 `src` 加载，`Editor` 从 `dist` 来，两套 tiptap 实例下扩展根本没挂到同一个 registry。§14.10 当时把它记成「HEAD 就有」，结论错了。

### 15.3 做法：一份规则，喂三个地方

新增 `scripts/local-tiptap-aliases.mjs`：以 `package.json` 的 `file:` 依赖为唯一真源，读每个包的 `exports`，生成 77 条映射（36 个裸包名 + 41 条子路径，如 `@tiptap/pm/state`、`@tiptap/extension-list/item`）。按 `find` 长度倒序返回 —— 字符串 alias 是前缀匹配，`@tiptap/extension-list` 排在前面会把 `/item` 一起吃掉。

| 消费方 | 接法 |
| --- | --- |
| `vite.config.ts` | `...createLocalTiptapAliases(__dirname)` 替换原先手写的 4 行 |
| `vitest.config.ts` | 同上，替换原先 3 条正则 alias |
| `tsconfig.json` | `paths` 展开成 77 条静态条目（JSON 不能运行时生成） |

新增 `local-tiptap-paths.test.ts` 守住 tsconfig 那一份：它会比对各包 `exports` 与 `paths` 是否逐条一致。vite / vitest 的 alias 由 `package.json` 现场生成、不会漂，所以只有手写的 tsconfig 需要盯。（`@tiptap/pm` 包本身没有 `"."` 导出，只有子路径，因此不强制裸包名映射。）

### 15.4 结果

| | 改动前 | 改动后 |
| --- | ---: | ---: |
| 解析到 `node_modules` 的 vendored 包 | 34 / 36（只有 core、markdown 被映射） | **0** |
| `tiptap-resolution.test.ts` | 失败 | 通过 |
| `markdown-editor.select-all.test.tsx` | 失败 | 通过 |
| editor 套件 | 3 个用例失败（扩展顺序 / 模块身份 / `is-empty`） | **113 文件 / 1,201 用例全绿** |
| 其余相关套件（document/properties/preferences/table/workspace） | — | **144 文件 / 835 用例全绿** |
| 启动图 raw / gzip | 986,301 / 305,992 | 986,301 / 305,978（不变） |
| 编辑器首开 raw / gzip | 1,509,749 / 465,959 | 1,512,712 / 464,843（+2,963 / −1,116） |
| `vite build` 耗时 | 1m29s | 2m40s |

启动图零变化、编辑器 +2.9KB raw 但 gzip 反而小 1.1KB：源码经过 esbuild 转译后与上游 `dist` 的产物略有差异，属正常范围。构建时间翻倍是拿 TS 源码替代预编译产物的必然代价，换热的是「改 src 就生效」。

**没有删 `node_modules` 里那 36 份副本**：现在没有任何解析路径会落到它们（alias 覆盖全部 77 条 + 类型走 paths），删了反而让某些只读 `node_modules` 的工具链失效。安装树与 lock 不一致这件事仍建议单独用一次 `npm ci` 校正。
