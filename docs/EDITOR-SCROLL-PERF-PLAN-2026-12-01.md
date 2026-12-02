# 编辑器：滚动与重块装载优化方案

日期：2026-12-01　范围：`app/flowix-web/features/editor` 与 `features/multidimensional-table` 的滚动/装载路径
前序：`docs/EDITOR-ARCH-PERF-REVIEW-2026-12-01.md`（打开 / 打字 / 保存三条路径）

## 0. 结论速览

| 维度 | 现状 | 判断 |
| --- | --- | --- |
| 解析 | 12,050 字符文档 lexer 中位 **0.84ms**、p95 5.6ms，63 个顶层块 | 已足够快，不是本文的优化对象 |
| 滚动 | `table-reference` 每帧「写后读」是唯一的强制布局来源：3 块 = **3 次重排/帧**，同步耗时 0.2ms/帧。**已于 2026-12-01 修掉（§6.4）→ 0.01 次/帧、0.1ms/帧** | 已处理；光标侧每帧测量仅 0.03ms，不值得动 |
| 重块装载 | 表格引用 4 段串行瀑布 ×3、组件块 iframe 同步装 48.6% 的正文、加载态无固定高度 | 次要瓶颈，造成开档后连续三次布局跳变 |
| 样式匹配 | `editor.css` 约 260 个规则块中 **217 个选择器**带 `:where(:not(... *))` 双重排除守卫 | 放大每一次样式重算的成本 |

一句话：**这篇文档慢，不是因为它长，而是因为它装了几块"活的"东西**——3 个表格引用、1 个 HTML 组件块、1 个视频播放器。它们各自在滚动帧里注册了回调，而这些回调之间还能互相触发。

三件最该做的事，按性价比排：

1. **让滚动帧不再做强制布局**（S1 + S2，纯性能修复，不改交互）。
2. **重块延迟装载 + 固定占位**（H1 + H3，消掉开档后的连续布局跳变）。
3. **把这套东西纳入门禁**（O1 + O2），否则半年后又会退回去。

> S3 已于 2026-12-01 落地（§6.1）。它断掉了"静止时逐帧写样式 → 光标重算"的回路（60 次/60 帧 → 0），但**持续滚动期间收益为 0**：scroll 事件本来就会调度同一帧的渲染，回路的第二次调度被 rAF 去重。
>
> 实测把"写后读"的单价钉在 0.07–0.10ms/次（随元素数增长，干净读 ≈0）。一帧 1–2 次，占预算 1% 量级——**这解释不了"滑一下就卡"**。
>
> 组件块也测了（§3.3）：代价在装载（+28ms、一次 240px 跳变），滚动期间为 0；视频是 `autoplay=0`。三块加起来**约 0.2ms/帧**（§6.2），在 Chromium 里算不出卡顿。**下一步必须拿 WKWebView 真机数据**，探针见 §6.2 的 `scroll-probe.js`。
>
> S2 已于 2026-12-01 落地（§6.4）。滚动路径上唯一量得出来的每帧浪费就是它的"写后读"：**3 块 = 3 次强制重排/帧、0.2ms/帧**，改成全局两阶段后降到 **0.01 次/帧、0.1ms/帧**，且不再随引用块数量增长。这是"让滚动更流畅"这条目标下唯一有实测支撑的改动。

---

## 1. 实测基线

### 1.1 文档构成

被测文档：一篇科技快讯笔记，12,050 字符 / 63 个顶层块，含 3 个多维表格引用、1 个自定义 HTML 组件（个人名片）、1 个 B 站视频、1 张原生表格、1 段原样 HTML 表格。

| 构成项 | 数量 / 体量 | 备注 |
| --- | ---: | --- |
| `tableReference` 节点 | 3 | 每块挂一个 scroll 监听 + 一个 React root |
| `customComponentBlock` 节点 | 1 | 占全文 **48.6%**（5,852 字符），其中 `<style>` 3,731 字符 |
| `videoEmbed` 节点 | 1 | 跨域 iframe |
| 原生 `table` | 1 | 11 行 |
| `html` token | 17 | 含一段 962 字符的单行原样表格 |
| `paragraph` | 31 | 其中 4 个是 `&nbsp;` 空段落 |
| 最长单行 | 962 字符 | 原样 HTML 表格 |

### 1.2 解析耗时

| 指标 | 数值 | 说明 |
| --- | ---: | --- |
| lexer 中位 | 0.84ms | 7 次采样中位数，Node 单进程 |
| lexer p95 | 5.61ms | 首次调用含 JIT 预热 |
| 顶层块 | 63 | 体量对解析完全友好 |

对照既有评审 §3.1：200KB 文档解析 23~54ms。**这篇 12KB 的文档在解析上只花了 1ms 量级，占一次打开的比例不到 5%。**把优化力气放在解析上是错的。

结论：优化对象是**重块的挂载成本**与**滚动帧的逐帧成本**，与正文长度无关。

---

## 2. 滚动热路径拆解

### 2.1 一帧滚动里谁在干活

| 来源 | 位置 | 每帧做的事 | 强制布局 |
| --- | --- | --- | :---: |
| `stable-caret` | `extensions/stable-caret/stable-caret.ts:366` | `window` 捕获阶段收滚动 → rAF → 重算光标几何 | **是** |
| `table-reference` ×3 | `multidimensional-table/table-reference-node.tsx:79` | 直接监听滚动面板 → rAF → 同步排版 + 表头吸顶 | **是 ×2** |
| 会话位置回写 | `workspace/public/session-view-state-api.tsx` | 250ms 节流写 store | 否 |
| 表格浮层 | `extensions/table/table-reorder.ts:348` | 滚动时隐藏把手 | 否 |

其中只有前两条真的产生布局工作，但它们都落在每一帧里。

**`stable-caret` 的每帧成本**（`render()`）：

- `stable-caret.ts:470` `view.coordsAtPos(...)` —— ProseMirror 从位置走回 DOM 取 bounding rect，最贵的一步；
- `stable-caret.ts:474` `getComputedStyle(this.view.dom).overflowY` —— 每帧一次样式查询，且它的结果在一篇文档内是常量；
- `stable-caret.ts:474-482` 后续三次 `getBoundingClientRect`；
- 随后无条件写 `caret.style.left/top/width/height`（`stable-caret.ts:534-538`），把上一步刚读干净的布局又标脏；几何变化时还会 `void this.caret.offsetWidth`（`:546`）强制同步重排。

注意它**先算几何、后判可见性**：光标滚出视口时仍然完整跑一遍 `coordsAtPos`，然后才 `hide()`。长文档往下滚、光标留在原处时，这部分是纯粹的白跑。

**`table-reference` 的每帧成本**：顺序是"读 → 读 → 写 → 读 → 读 → 写"。

```
:91  pane.getBoundingClientRect()      ← 读
:92  dom.getBoundingClientRect()       ← 读
:98  dom.style.setProperty(...)        ← 写   ┐
:99  dom.style.setProperty(...)        ← 写   ├ 布局已脏
:114 pane.getBoundingClientRect()      ← 读   ┘ 强制同步重排 #1
:118 header.getBoundingClientRect()    ← 读   ┐
:119 table.getBoundingClientRect()     ← 读   ┘ 又一次重排
:124 header.style.transform = ...      ← 写
```

写后立刻读，浏览器只能当场把布局算出来。一块每帧两次重排，文档里有 3 块就是 6 次。

### 2.2 反馈回路：真实存在，但收益不在滚动时

`stable-caret.ts:331` 在**编辑器整棵子树**上挂了 `MutationObserver`，属性过滤为 `['class', 'style', 'src']`（`:346`）。而 `table-reference` 每帧都在写 `style`，所以这条记录必然命中：

1. 滚动 → `table-reference` 写 inline style；
2. MutationObserver 收到 `style` 记录，判定 `layoutChanged`，调 `schedule()`；
3. rAF 里 `stable-caret.render()` 再跑一次 `coordsAtPos` + `getComputedStyle` + `getBoundingClientRect`。

**但它并不构成"同帧二次布局"。**`schedule()`（`:424`）有 `if (this.frame !== null) return` 的去重，而滚动事件在每一帧本来就会先调度一次 render。实测（§6.1）：60 帧持续滚动里光标几何读取始终是 **1 次/帧**，改动前后没有差别——回路的第二次调度被去重掉了。

回路真正咬人的场景是**不滚动时的逐帧写入**：

- 组件块的自动测高（`custom-component-block.tsx:54`）按 ResizeObserver 回调重写 iframe 高度；
- 表格引用的 `syncEmbeddedTableLayout` 也会被自身的 ResizeObserver 唤醒。

这些写入没有 scroll 事件陪着，于是每一次都等价于"额外一帧 caret 重算 + 一次写后读"。实测 60 帧连续写入：改动前 **60 次**光标重算（累计 2.7–6.4ms），改动后 **0 次**。

至于"写后立刻读"的强制布局单价，实测随元素数增长：86 元素 0.071ms、246 元素 0.073ms、646 元素 0.101ms，而干净读 ≈0.001ms。量级不大，但它是一个**可以随内容增长**的固定税。

### 2.3 观察器的隐性成本

- `stable-caret.ts:404`：`new Set([view.dom, ...view.dom.querySelectorAll('*')])` —— 把一个 `ResizeObserver` 观察到了编辑器里的**每一个元素**上，并且每次 childList 变化都重跑一次这个查询与差集。这篇文档渲染后编辑器子树是几百个节点，其中 3 个表格引用各自还会塞进一整张数据表。观察数随重块数量线性增长，任何一次布局变化都要被它们各自回调一遍。
- `table-reference-node.tsx:76-78`：每个引用块再挂一个 `ResizeObserver`，一次观察 3 个目标（自身、`view.dom`、滚动面板）。3 块 = 9 条观察 + 3 个监听。

### 2.4 样式匹配税

`styles/editor.css` 共约 260 个规则块，其中 **217 个选择器**带同样的双重排除守卫：

```css
:where(:not(.agent-conversation-surface, .agent-conversation-surface *, .table-reference-node, .table-reference-node *))
```

`.x *` 形式是后代选择器，每个元素匹配时都要向上查祖先链，且 `:where()` 不降低匹配成本、只降低优先级。这条守卫让"样式重算"这个动作在编辑器子树里的单位成本高于普通页面——而 2.2 的回流恰好让每帧都触发一次重算。

### 2.5 平台前提

Tauri 在 macOS 上是 **WKWebView**，Windows 是 WebView2（Chromium），Linux 是 WebKitGTK。所以：

- 强制同步布局在 WKWebView 上比 Blink 更贵，2.1 / 2.2 的结论在 macOS 上更容易被感知；
- `content-visibility: auto` 在 WKWebView 需要较新系统版本（Safari 18 / macOS 15.4 起），**不能**作为主要手段；
- `requestIdleCallback` 在 WebKit 上不存在（仓库里 `app/app.tsx:202` 已经是"有则用、无则退回"的写法，新代码请沿用这个前提）。

---

## 3. 挂载路径：重块的装载成本

### 3.1 表格引用是四段串行瀑布

`collection/use-collection-reference.ts:33-47`，每个引用块各自走一遍：

| 段 | 动作 | 阻塞点 |
| --- | --- | --- |
| 1 | `lazy(() => import('./table-document-view'))` | 等 chunk 下载解析 |
| 2 | `collections.resolve(notebookId, collectionId)` | IPC |
| 3 | `externalDocuments.read(path, root)` | IPC |
| 4 | `parseCollectionDocumentV2(content)` | YAML 解析 |

3 个引用 = 3 次 chunk 等待（可并行）+ **6 次串行 IPC** + 3 次 YAML 解析，且没有任何跨引用/跨文档复用：同一篇文档里两个引用指向同一个集合时也会各读一遍。

### 3.2 加载态没有固定高度

`table-reference-node.tsx:306` 的 Suspense fallback 只有一行文字（"正在加载多维表格…"），没有 `min-height`。于是打开一篇带表格引用的笔记，看到的是：

骨架(一行高) → 数据到位 → 整张表(几十行高)

这次高度跳变会让 `stable-caret` 的 ResizeObserver（观察的是每一个元素）、`table-reference` 自己的 ResizeObserver、以及表头吸顶的几何缓存**同时失效重算**，而它们都在同一帧里做强制布局。

### 3.3 组件块是同步装载的一整个 HTML 文档

`extensions/custom-component/custom-component-block.tsx:132` 在 node view 构造期同步赋值 `preview.srcdoc = ...`，浏览器随即要解析一个新文档、跑一遍该文档的样式与布局。

这篇文档里它占 48.6%（5,852 字符，其中 3,731 字符是 `<style>`）。再看它的高度分支：

```ts
// custom-component-format.ts:78
const heightHint = /data-flowix-preview-height\s*=\s*["']?(\d{1,4})/i.exec(html);
return heightHint ? Math.max(160, Math.min(960, Number(heightHint[1]))) : null;
```

`null` 表示"作者没给高度"，会走 `custom-component-block.tsx:60-131` 那条分支：`sandbox` 从 `''` 改成 `allow-same-origin`、`scrolling` 改成 `auto`、挂 `ResizeObserver` 观察内容与 iframe 自身。

**实测（真实扩展 + 这篇笔记的 5,694 字符 HTML，headless Chrome）**：

| 指标 | 自动测高（现状） | 定高提示（H1） |
| --- | --- | --- |
| node view 构造 | **34.1ms** | **6.0ms** |
| 高度写入次数 | **2 次**（`256px` → `496px`，约 50ms 处） | 1 次（`504px`，构造期即定） |
| 稳定后 iframe 内部可滚动 | **否**（`scrollHeight 496 == clientHeight 496`） | 否（`scrolling="no"`） |
| 跨文档测一次的单价 | 0–0.1ms | 不测 |

据此修正三处此前的判断：

1. **"每帧跨文档测量"不成立。**这张卡片里没有任何 `animation` / `transition`，`ResizeObserver` 只在装载、内容尺寸变化、字体就绪时触发一次。滚动期间它**不测量**。
2. **"滚轮被 iframe 吃掉"在稳定后不成立。**自动测高会把 iframe 高度设成内容高度，内部没有溢出，也就没有独立滚动。会吃掉滚动的窗口只有装载后那 ~50ms，而那时 iframe 还是 `visibility:hidden` 的 256px 占位。
3. **真正要付的代价在装载**：多 28ms 构造、一次 **240px 的高度跳变**、以及 `allow-same-origin`（把组件 HTML 放进与主文档同源的上下文）。

也就是说 H1 的收益是**开档体感**（少 28ms + 少一次跳变 + 收窄沙箱），不是滚动帧预算。

### 3.4 视频播放器：已做对一半

`extensions/video-embed/player-loading.ts` 已经用 `IntersectionObserver` 推迟超时计时、加载期间用遮罩覆盖。但**加载完成后不会因为滚出视口而卸载**——玩家一直活着，持续跑自己的 rAF 与解码。这一项列为观察，不在本批改（改为"离开视口卸载"会丢失播放进度，需要产品决策）。

---

## 4. 方案

### 4.1 P0：让滚动帧不再做强制布局

#### S1 光标层：把"重算几何"和"重定位/裁剪"拆开

**问题**：`stable-caret.render()` 把两件不同频次的事捆在一起——几何重算（贵，只在选区/文档/尺寸变化时需要）和视口裁剪（便宜，每次滚动都变但只是算术）。

**关键洞察**：光标层是嵌在滚动内容里的，滚动时 `layerRect` 与光标 rect **同步平移**，所以

```
left/top = (rect.left - layerRect.left) / scale   ← 滚动不改变
insets   = inputRect - layerRect                  ← 滚动改变，但只是 ±scrollDelta
```

**改法**：缓存上一次的 `layerRect` / `viewportRect` / 光标 rect，滚动路径只做减法：

```ts
// 滚动回调（每帧）
private readonly onScroll = (): void => {
  if (this.frame !== null || this.lastGeometry === null) return;
  this.frame = requestAnimationFrame(() => {
    this.frame = null;
    const delta = this.scroller.scrollTop - this.lastScrollTop;
    this.lastScrollTop = this.scroller.scrollTop;
    this.applyViewportClip(delta);   // 纯算术 + 一次 clipPath 写
    this.updateVisibility(delta);    // 纯算术，决定要不要 hide
  });
};
```

只有在 `selectionUpdate` / `transaction` / `resize` / `fonts loadingdone` 时才走完整 `render()`。

**预期收益**：滚动帧里 `coordsAtPos`、`getComputedStyle`、`getBoundingClientRect` 从"每帧 5 次"降到 **0 次**。

**风险**：光标"重新进入视口"的时机要靠算术预测，边界情况（缩放、`clipPath` 失效、字体延迟加载）必须有回退——建议 `updateVisibility` 判定"即将可见"时再走一次完整 `render()`，把算术当作快速通道而不是唯一通道。

**验收**：3 个数字——滚动一屏内的 `coordsAtPos` 调用次数为 0；`getComputedStyle` 调用次数为 0；光标在视口外滚动时 CPU 无 `Layout` 采样。

#### S2 表格引用：读写分离 + 可见性门控

**改法（两件事，独立可上）**：

1. **读写分离**：把 `syncEditorLayout` + `syncEmbeddedTableHeader` 的所有 `getBoundingClientRect` 提到最前面一次性读完，再统一写 style。消掉 `:98` 写入与 `:114` 读取之间的强制重排。
2. **可见性门控**：滚动监听只在**本块进入视口**时有效。`IntersectionObserver` 在仓库里已是既有手法（`view-image.ts:244`、`player-loading.ts:53`、`use-table-scroll-loading.ts:17`），照抄即可。表头吸顶本来也只在可见时有意义。

```ts
// observeEditorLayout 内
this.visibilityObserver = new IntersectionObserver(([entry]) => {
  if (entry.isIntersecting) pane.addEventListener('scroll', this.scheduleEditorLayoutSync, { passive: true });
  else pane.removeEventListener('scroll', this.scheduleEditorLayoutSync);
}, { root: pane });
```

**预期收益**：一篇有 3 个表格引用、但当前只看到 1 个的文档，每帧布局次数从 6 降到 2 甚至 0。

**风险**：边界处的"刚滚进来还没同步"会出现一帧的表头错位。用 `rootMargin: '200px'`（提前 200px 唤醒）消除。

**验收**：滚动帧内 `getBoundingClientRect` 调用次数 ≤ 视口内引用块数 × 3，且**不存在"写后读"**（可用 O2 的测试断言）。

#### S3 观察器收敛

| 位置 | 现状 | 改法 |
| --- | --- | --- |
| `stable-caret.ts:331-349` | 编辑器整子树 `MutationObserver`，含 `style` | 从 `attributeFilter` 里移除 `style`；class 变化已够用，几何变化另有 `ResizeObserver` 兜底 |
| `stable-caret.ts:404` | `ResizeObserver` 观察编辑器里每个元素 | 只观察 `view.dom` + 尺寸敏感的块级元素（表格/iframe/组件块），或用 `getBoundingClientRect` 的缓存比较代替 |
| `table-reference-node.tsx:76-78` | 每块观察 3 个目标 | 观察 `this.dom` 一个即可；`pane` 与 `view.dom` 共享，提到模块级单例 |

**预期收益**：断掉 2.2 的反馈回路——这是**单项收益最大**的一条，因为它同时消掉了 `table-reference` 与 caret 之间的同帧二次布局。

**风险**：移除 `style` 过滤后，某些"只改样式不改尺寸"的场景（如主题切换导致行高变化）可能漏更新。`typographyObserver`（`:351`）已经在观察 `documentElement` 的 `style`，覆盖了主要的排版变更路径。

#### S4 样式守卫收敛（可选，需平台门控）

217/264 条规则带同一段排除守卫。可选方向：

- 改成在排除子树的**根**上做一次性地毯重置，而不是每条规则都排除一次；
- 或用 `@scope (.markdown-editor) to (.agent-conversation-surface, .table-reference-node)`（Safari 17.4+ / Chrome 118+）替代 `:where(:not(... *))`。

**判断**：收益取决于 S1/S2/S3 落地后还剩多少样式重算。**建议先做 S1-S3 再回来看这条**，不要一上来改 217 条规则——那是风险最高、验证最麻烦的一项。

### 4.2 P1：重块的装载

#### H1 组件块默认带高度提示 + 可见时才装载

**改法**：

1. `custom-component-picker` 插入组件时，若组件 HTML 没有 `data-flowix-preview-height`，就在最外层元素上补一个（取 `document` 内测量值或组件默认值），让定高分支成为默认路径；
2. 对**已存在的**文档，在 `getComponentPreviewHeight` 返回 `null` 时先走"定高骨架 240px + 可见后再测量"，而不是立刻进 `allow-same-origin`。
3. 组件块 iframe 的 `srcdoc` 赋值推迟到 `IntersectionObserver` 首次可见（`rootMargin: '300px'`）。

**验收**：`sandbox` 属性不再出现 `allow-same-origin`（除非组件确实需要自适应高度）；开档时 iframe 文档解析次数从"整篇文档内所有组件块"降到"首屏内组件块"。

**实测收益边界（§3.3）**：定高后构造从 34.1ms 降到 6.0ms、高度跳变从 2 次降到 1 次（少一次 240px）。**滚动期间没有收益**——这条路不值得按"滚动优化"来排期，它的价值是开档体感与沙箱收窄（3,731 字符的 `<style>` 不再进入同源上下文）。

**风险**：定高会裁剪内容。要么在产品层要求"组件必须自报高度"，要么保留自动测高但只在 `isIntersecting` 期间跑——**这条需要产品确认**（组件是否允许"高度不自适应"）。

#### H2 表格引用去重与缓存

| 层 | 改法 |
| --- | --- |
| 同文档内 | `collectionId` 相同的引用共用一个 `useCollectionReference` 结果（现成的 React 上提或轻量 store） |
| 跨文档 | `parseCollectionDocumentV2` 结果按 `(collectionId, indexSequence)` 做 LRU，容量 8~16 |
| 预取 | 文档解析完成后（`doc.content.size` 已知、首帧已画），按 `requestIdleCallback || setTimeout` 顺序预取引用块的集合数据 |

**验收**：打开含 3 个表格引用的文档，`collections.resolve` / `externalDocuments.read` 的 IPC 次数从 6 降到 ≤3（去重后仍存在的部分）；第二次打开同一文档时命中缓存，IPC 为 0。

#### H3 加载态固定占位

Suspense fallback 与"数据未到"的占位都给定 `min-height`（例如 `min-height: 220px`），并保持与最终表格一致的宽度与圆角。

**验收**：打开含表格引用的文档，`LayoutShift` 采样（PerformanceObserver，`layout-shift`）的 CLS 为 0；`table-reference` 的 ResizeObserver 在一次开档中触发次数从"每次高度变化一次"降到 1。

### 4.3 P2：可观测与门禁

#### O1 `scroll:frame` 采样

`lib/perf-probe.ts` 已有恒开的桶式采样。新增一个桶，只在 `import.meta.env.DEV` 或显式开启时 `performance.mark`：

| 字段 | 含义 |
| --- | --- |
| `frameMs` | 滚动帧内从 scroll 事件到 rAF 结束的耗时 |
| `layoutReads` | 该帧 `getBoundingClientRect` + `coordsAtPos` + `getComputedStyle` 的调用数 |
| `heavyBlocks` | 文档内 `tableReference` / `customComponentBlock` / `videoEmbed` 的数量 |

`__flowixPerf.summary()` 里就能直接看到"这篇文档每帧读了几次布局"。

#### O2 `scroll-frame-budget.test.ts`

仿 `extensions/document-traversal-budget.test.ts` 的写法——**断言访问量而不是耗时**，不受机器快慢影响：

```ts
// 桩掉 getBoundingClientRect / getComputedStyle，计数
// 构造含 N 个 tableReference + 1 个 customComponentBlock 的文档
// 触发滚动 → 等一帧 → 断言 layoutReads <= N_visible * 3
```

**这条测试的价值**：`document-traversal-budget.test.ts` 守的是"打字不再全文档扫描"，滚动这条路径目前**完全没人守**。哪天后人再往 scroll 回调里加一次 `getBoundingClientRect`，就是这条测试该红的时候。

#### O3 清单登记（轻量）

新增一条约定，写进 `CLAUDE.md` 的编辑器章节：**任何新的 `scroll` 监听都必须在 `docs/EDITOR-SCROLL-PERF-PLAN-2026-12-01.md` §2.1 的表里登记，并说明是否读布局**。当前 4 条监听里 3 条读布局，这个比例值得被显式管理。

---

## 5. 验收与复跑

| 编号 | 验收信号 | 复跑方式 |
| --- | --- | --- |
| S1 | 滚动一屏 `coordsAtPos` / `getComputedStyle` 调用数 = 0 | O1 的 `scroll:frame` 采样 |
| S2 | 无"写后读"；读次数 ≤ 可见引用块 × 3 | O2 测试 |
| S3 | 反馈回路消失：写 style 不再触发 caret 重算 | O2 测试 + 断点 |
| S4 | 样式重算耗时（DevTools Performance 的 `Recalculate Style`）下降 | 人工录帧，前后对比 |
| H1 | `allow-same-origin` 不再出现；iframe 解析次数 = 首屏组件块数 | 运行时断言 + O1 的 `heavyBlocks` |
| H2 | IPC 次数减半；二次打开命中缓存 | 日志计数 `collections.resolve` |
| H3 | CLS = 0 | `PerformanceObserver({ type: 'layout-shift' })` |

统一复跑：

```bash
npm run check:markdown-parse-perf                                   # 确认解析没退（S1-S4 不应影响它）
npx vitest run app/flowix-web/features/editor/extensions/document-traversal-budget.test.ts
npx vitest run app/flowix-web/features/editor/extensions/scroll-frame-budget.test.ts   # O2 新增
node .build/perf-scroll/parse-real-doc.mjs <某篇带重块的笔记.md>      # 本文新增，见 §7
```

真实观感以 macOS（WKWebView）为准，用 Web Inspector 的 Timeline 录一段滚动，看 `Layout` / `Recalculate Style` 在每帧里的占比；Windows（WebView2）用 DevTools Performance，Chrome 会直接标注 *Forced reflow is a likely performance bottleneck* 并给出堆栈。

---

## 6. 执行顺序

| 批次 | 内容 | 风险 | 依赖 |
| --- | --- | --- | --- |
| 已落地 | ~~S3~~ ✅ 2026-12-01（§6.1） | 低 | 无 |
| 已落地 | ~~S2~~ ✅ 2026-12-01（§6.4）：读写分离 + 视口门控 + 滚动条比值守卫 | 中 | 无 |
| 第一批（下一批） | **S1**（仅 0.03ms/帧，建议长期搁置） | 高 | 无 |
| 第二批 | **H3 → H2 → H1** | 中（H1 需产品确认） | 无 |
| 第三批 | **O1 → O2 → O3** | 低 | 建议与第一批同时做，否则改完无法自证 |
| 待定 | **S4** | 高（217 条规则） | 第一批落地后重新评估收益 |

~~为什么 S3 排在 S2/S1 前面：它是唯一一条能单独断掉反馈回路的改动……~~

**上面这条排序被实测推翻了，见 §6.1。**修正后的判断：S3 值得做（便宜、且是组件块测高回路的前置），但它**不是滚动卡顿的主因**——持续滚动时它的收益是 0，因为 scroll 事件已经调度了同一帧的渲染。真正吃帧预算的是 S2 的写后读与 S1 的每帧测量，这两个才是下一批该动的。

### 6.1 S3 实测（2026-12-01 落地）

改动三处：

| 位置 | 改法 |
| --- | --- |
| `stable-caret.ts` MutationObserver | 不是删掉 `style` 过滤（那会打死 `:464` 的「根上字号变化仍要更新」），而是**忽略 `contenteditable="false"` 子树内的 style 写入**——四个嵌入块（表格引用 / 组件块 / preserved HTML / 视频）都以这个属性标根 |
| `stable-caret.ts` 观察器 | childList 变化时只观察**新增子树**，不再对全文 `querySelectorAll('*')` 重扫 |
| `table-reference-node.tsx` | 每个引用块从观察 3 个目标收敛到 1 个（自身），pane/editor 的尺寸变化必然带出块自身变化 |

实测环境：真实 Chrome（headless）+ 真实布局 + 仓库 `editor.css` / `multidimensional-table.css`，3 个模拟引用块，60 帧。脚本 `.build/perf-scroll/run-scroll-budget.mjs`（不污染仓库）。

| 场景 | 改动前 | 改动后 | 结论 |
| --- | --- | --- | --- |
| 持续滚动（有块逐帧写样式） | 1.0 次 caret 读/帧，累计 1.4ms | 1.0 次/帧，累计 1.0–2.4ms | **无差别**，回路被 rAF 去重 |
| 持续滚动（块写+读，复刻 `syncEmbeddedTableHeader`） | 块同步 0.16ms/帧 | 0.14–0.19ms/帧 | 无差别（这属于 S2） |
| **静止逐帧写入（不滚动）** | **60 次 caret 重算 / 60 帧，2.7–6.4ms** | **0 次 / 0ms** | 回路真的被断掉 |
| 600 元素文档插入一段（childList → 观察器） | 0.5ms/次 | 0.3ms/次 | 省 0.2ms/次 |

「写后读」的强制布局单价（同一页面，元素数递增）：

| 元素数 | 干净读 | 写后读 | 差 |
| --- | --- | --- | --- |
| 86 | 0.0007ms | 0.071ms | 0.070ms |
| 246 | 0.0007ms | 0.073ms | 0.073ms |
| 646 | 0.0013ms | 0.101ms | 0.100ms |

**怎么读这组数**：强制布局是真的（干净读 ≈0，写后读 0.07–0.10ms 且随元素数增长），但一帧只有 1–2 次这种读，合计 0.1–0.2ms，占 16.7ms 预算的 1% 左右。也就是说：**这条链不是"滑一下就卡"的解释**。剩下更可疑的是组件块 iframe（独立滚动容器 + 跨文档测高）与视频 iframe 的合成层，它们在本探针里没有建模，需要下一步单独测。

**副作用与回归**：`stable-caret.test.ts` 41 条全过（含 `:464`）；`multidimensional-table` + `stable-caret` 共 263 条全过；`tsc --noEmit` 干净；`editor-tables` 冒烟 7 项失败为存量（改动前后逐字相同）。

### 6.2 一帧滚动的账，到此已经算完

把已测的三块拼起来（同一篇文档，Chrome 真实布局）：

| 来源 | 每帧成本 | 依据 |
| --- | --- | --- |
| 光标几何测量（S1） | 0.03ms（1 次/帧） | §6.1 |
| 表格引用写后读（S2） | 0.16ms（3 块合计） | §6.1 |
| 组件块 | **0**（只在装载时 34ms + 1 次 240px 跳变） | §3.3 |
| 视频播放器 | 0 解码（`autoplay=0` + `loading=lazy`） | `providers/bilibili.ts:51` |
| Markdown 解析 | ≈1ms（一次性） | §1.2 |
| **合计** | **≈0.2ms / 16.7ms 预算** | |

**这条账在 Chromium 里算不出"卡"。**所以要么是 WKWebView 把这些操作放大了（强制布局、`:where(:not(... *))` 匹配在 WebKit 里都更贵），要么成本根本不在样式/布局，而在**绘制与合成**（多层 iframe、卡片阴影与径向渐变、`overlay-scrollbar` 的自绘滚动条）——这两类都超出现有探针能测的范围，headless Chrome 也不做真实合成。

所以下一步不该再堆合成探针，而是拿真机数据。仓库已有 `__flowixPerf`（`lib/perf-probe.ts`）可以从 WebView 控制台 `dump()`，但它只覆盖打开/保存，没有滚动帧。新增的控制台探针补这一段：

```bash
# 用法见文件头注释：粘贴到 Web Inspector 控制台 → 滑 3–5 秒 → __scrollProbe.stop()
.build/perf-scroll/scroll-probe.js
```

它输出 `frames.p50/p95/max`、`over33ms`、掉帧瞬间视口内的重块名（`longFrames[].heavy`），以及 LoAF 明细里的 `styleLayout` 毫秒数。**`styleLayout` 就是判据**：

- `styleLayout` 占掉长帧的大头 → 是布局/样式，S1/S2/S4 值得继续做；
- `styleLayout` ≈ 0 而 `blocking` / `scripts` 大 → 是 JS，方向要换；
- 长帧与 `heavy` 里的某个块高度相关 → 直接锁定那个块；
- LoAF 不可用时只看 `frames`，至少能确认"到底有没有掉帧"——如果 `over33ms` 是 0，那"卡"就不是帧预算问题，是输入延迟或视觉跳变，优化对象完全不同。

自验证：`node .build/perf-scroll/verify-scroll-probe.mjs` 会注入 45ms 长任务，确认探针能抓到并在 `heavy` 里点名 `table-reference-node`。

### 6.3 补测：块"滑到才装载"这条假设，也是否定的

上一版留了一个很可能成立的猜测：组件块 iframe 带 `loading="lazy"`（`custom-component-block.tsx:36`），那么"装载 + 跨文档测量 + 240px 撑高"应当发生在**滚动过程中**，正好对齐"滑到那个位置卡一下"。用 `run-component-block.mjs` 的 `enterAuto` / `enterFixed` 场景验证（块放在 300 段正文之后、约 8000px 处，逐帧下滚到它）：

| 观测 | 结果 |
| --- | --- |
| 块是否在滚动中才装载 | **否**，`loadAtFrame = 0`，滚动开始前已完成 |
| 滚动时的帧 p50 / max | 16.6 / 17.4ms |
| `over33ms` | **0** |

原因：iframe 用的是 `srcdoc`，文档内容内联在属性里，没有网络请求可延后，`loading="lazy"` 对 `srcdoc` 不生效。**所以组件块的成本全部压在开档那一刻，不在滚动路径上。**这条假设可以划掉。

顺带把 §3.3 的两个数字修正（同一探针、同一份 5.7KB 组件 HTML）：

- `34.1ms` 是**冷启动首块**（含编辑器 CSS/字体首次样式计算），热态单块构造约 5ms；
- 代价**不随块数线性增长**，而是收敛在一个固定窗口：

| 块数 | 自动测高（全部稳定耗时 / 高度写入次数） | 定高提示 |
| --- | --- | --- |
| 1 | 27.1ms / 2 次 | 3.6ms / 1 次 |
| 3 | 45.6ms / 6 次 | 3.9ms / 3 次 |
| 5 | 46.2ms / 10 次 | 3.0ms / 5 次 |

结论：**H1 的收益要按"消掉 N 次 240px 视觉跳变 + 收窄沙箱"来算，不按"省 28ms × N"来算。** 时间上只有 ~40ms 量级，属于体感打磨，不是性能瓶颈。§3.3 里"每帧跨文档测量""滚轮被 iframe 吃掉"两条旧说法已在上一版撤回，此处不再重复。

### 6.4 S2 落地：读写分离 + 视口门控（2026-12-01）

滚动路径上唯一被量出来的每帧浪费就是这一条，所以按"让滚动更流畅"的目标先做它。改动两处：

**`table-reference-node.tsx`**

- 原实现每个 node view 在自己的 rAF 里「读 pane → 读 dom → 写 2 个属性 → 读 thead → 读 table → 写 transform」。写完立刻读——教科书式的写后读，每块每帧 1 次强制重排。
- 改成**跨块的全局两阶段**：一帧内先让所有引用块把几何读完（`collectLayoutSync`），再统一写（`applyLayoutSync`）。原来块与块之间也串行，第 2 块的读会撞在第 1 块的写上；现在一帧最多一次重排。
- 写之前先比值：`--multidimensional-table-editor-pane-width` / `--leading-space` 只在宽度变化时才动，滚动期间保持原值。**等值写入同样会让样式失效**，这是原来每帧 6 次写入里被白扔的 4 次。
- 加 `IntersectionObserver`（`root: pane`，`rootMargin: 60%`）：离屏的引用块不再逐帧对齐表头。60% 的余量保证进入视口前已经恢复同步，看不到错位；离屏期间保留上一次位移，不做无意义的清除。

**`shared/lib/scrollbar-controller.ts`**

自绘滚动条每帧都写 4 个属性（滑块尺寸、位置、两个 `data-*` 状态），但滚动时只有位置在变。同样加比值守卫。位置属性走 `transform: translateY(var(--overlay-scrollbar-thumb-top))`（`overlay-scrollbar.css:128`），不触发布局。

**实测**（`.build/perf-scroll/run-layout-batching.mjs`，3 个引用块 × 20 行、真实 `multidimensional-table.css`、90 帧真实滚动；两个模式交替跑 3 轮取中位）：

| 指标 | 改造前（interleaved） | 改造后（batched） |
| --- | --- | --- |
| 强制重排 / 帧 | **3.00** | **0.01** |
| 样式写入 / 帧 | 6.00 | 1.56 |
| 几何读取 / 帧 | 12.0 | 10.0 |
| 同步耗时 90 帧累计（3 轮中位） | 16.0–20.5ms | **4.3–5.7ms** |

剩下的 1.56 次写入几乎都是 `thead` 的 `transform`——滑块/表头位置本来就每帧都在变，这部分必须写；但它们发生在所有读取之后，不再触发重排。

需要说清楚的量级：0.2ms → 0.1ms 每帧，在 Chromium 的 16.7ms 预算里仍然很小。这条改动的价值不在"省了 0.1ms"，而在**滚动帧里不再有同步重排的屏障，且规模不随引用块数量增长**——3 块时是 3 次/帧，10 块时原本会是 10 次/帧。WebKit 上单次强制重排比 Chromium 更贵，这部分收益在真机上应当更明显，但本文无法实测。

**回归**：`features/editor` 1201 条、`multidimensional-table` + `shared` 316 条全过；`tsc --noEmit` 干净；`editor-tables` 冒烟仍是改动前那 7 项存量失败（逐字相同）。

**顺手纠正前文一个错误**：§3.2/§4 里写过"表格引用的 Suspense fallback 没有 `min-height`"——实际 `.table-reference-node__message` 已有 `min-height: 120px`（`multidimensional-table.css:1070`）。这条不成立，不要据此改动。

**落地后自查（2026-12-01 深夜）**：改完复看，发现并修掉三处自身缺陷，都不影响上面这组数字（复跑仍是 3.00 → 0.01、16.0–20.5ms → 5.3ms）。

1. `stable-caret.ts` 的 `isEmbedSelfSync` 用 `target.closest('[contenteditable="false"]')` 判边界，但 `closest()` 会**向上越过 `view.dom`**。只读编辑器、嵌套编辑器、agent 会话面板的外层容器同样带这个属性——一旦命中祖先，文档内所有 style 变更都会被当成"嵌入块自同步"丢掉，光标不再跟随字号变化。补 `this.view.dom.contains(embed)` 把边界锁在编辑区内部。
2. `scrollbar-controller.ts` 原来按轴循环「读 → 写」，写完纵向轴再读横向轴就是写后读；横竖两轴同时存在（宽表格、组件块）时正好踩中。改成先对所有轴 `geometry()` 再统一写。
3. `table-reference-node.tsx` 的跨块 rAF 里，一个块在收集阶段抛错会连带同帧其他块全部跳过。原实现各持一个 rAF，抛错只影响自己——这是合并带来的健壮性倒退。改为逐块 try/catch，失败块标记 `undefined` 跳过（不能当"无快照"去清样式）。

另外确认一条**不成立的风险**，避免后人误改：`contenteditable="false"` 并不只用于四个嵌入块——媒体库/资料列表/图片/视频/笔记链接/代码块只读区/行内 atom 等十余处 NodeView 都设了它。范围比最初判断更宽，但这恰好是想要的效果：这些节点都在写自己的内联样式，且外框尺寸变化由 `ResizeObserver` 兜底。

---

## 7. 复现方式

本文新增的实测脚本（放在 `.build/` 下，不污染仓库）：

```bash
# 用仓库自己的 markdown 管线解析一篇真实文档，输出 lexer 耗时与节点构成
node .build/perf-scroll/parse-real-doc.mjs "/path/to/note.md"
# → {"bytes":12050,"medianMs":0.837,"p95Ms":5.606,"topLevel":63,
#    "counts":{"tableReference":3,"customComponentBlock":1,"videoEmbed":1,...}}

# 真实 Chrome 布局下的滚动帧预算：esbuild 打包真模块 → headless Chrome → JSON
node .build/perf-scroll/run-scroll-budget.mjs --variant=before   # 改动前
node .build/perf-scroll/run-scroll-budget.mjs --variant=after    # 改动后
# → scroll / rest / observe / forcedLayout 四组，字段含义见 §6.1
```

`run-scroll-budget.mjs` 的关键设计：假块只做`table-reference` 会做的**写**（`--pane-width` 与 `thead` transform），**不读**几何。这样帧内任何强制布局都只能归因到光标层，避免把 S2 的写后读混进 S3 的结论里。

```bash
# 组件块：灌入笔记里真实的 <flowix-component-block> HTML，对比自动测高 / 定高提示
node .build/perf-scroll/run-component-block.mjs "/path/to/note.md"

# 真机（WKWebView）探针的自验证：注入 45ms 长任务，确认能抓到并归因
node .build/perf-scroll/verify-scroll-probe.mjs
```

改之前建议先跑一遍，确认"这篇文档到底装了几个重块"——**优化对象的选择比优化本身更重要**。

---

## 8. 不做的事

- **不给表格加行虚拟化**。多维表格已有 `EMBEDDED_TABLE_PAGE_SIZE` 分页与 `use-table-scroll-loading` 的加载更多，内嵌场景下行数被截断；`table-document-view.tsx` 1780 行、状态耦合深，虚拟化是另一个量级的改造，收益却排在上面的问题之后。
- **不把序列化搬进 worker**（沿用既有评审 §11 的判断）。
- **不引入 `content-visibility`**。WKWebView 需要较新系统版本，而收益依赖"跳过离屏渲染"，与本文的"减少每帧强制布局"不是同一件事；先做后者，前者等 S1-S3 落地后单独评估。
- **不为压 `new Editor` 固定成本做懒注册扩展**（沿用既有评审 §11 的判断）。
- **不把视频播放器改成"滚出视口即卸载"**。会丢进度，属于产品决策而非性能修复。

---

## 9. 需要先确认的事

1. **组件块是否允许"高度不自适应"**。H1 的定高路径收益最大，但会裁剪超长组件。若产品要求组件必须自适应，H1 只能退到"可见时才测量"。
2. **表格引用的跨文档缓存失效策略**。`collection-changed` / `notebook-changes` 事件已经存在（`use-collection-reference.ts:52-62`），缓存必须挂在同一套事件上，否则会出现"表格引用了旧数据"。
3. **`ResizeObserver` 观察范围收缩后，哪些块必须保留观察**。表格、iframe、组件块这三类会异步改变高度；纯文本块不需要。

---

## 10. 相关：NodeView 的 React 边界（另立方案）

本文只处理滚动/装载路径的帧成本。三个 `*-reference-node.tsx` 各自 `createRoot` + `setTimeout(() => root.unmount(), 0)` 的**所有权问题**不在本文范围内，已单独写成
`EDITOR-NODEVIEW-REACT-BOUNDARY-DESIGN-2026-12-02.md`（含实测数据：该改造**不带来帧预算收益**，收益在竞态消除与 Provider 收敛）。

---

## 11. 执行记录（2026-12-02）

按 §5 的建议顺序落地了第 1、2、4、5、6 条中的可执行部分，第 3 条（构建期样式作用域）按原计划单独开轮，第 6 条（平台能力自绘）按建议只记债不动。

| 条目 | 落地物 | 自证方式 |
| --- | --- | --- |
| O2 滚动/布局门禁 | `scripts/smoke/fixtures/editor-layout-reads.js`（新增 smoke case `editor-layout-reads`） | 对真实 `StableCaret` 与 `createTableBreakoutPlugin` 断言**计数**：嵌入块自写样式不得触发光标重测、只读祖先不得吞掉根样式变更、50 次事件合并成一次测量、一批 resize 只读 8 次几何且强制重排为 0 |
| 冒烟门禁转绿 | `scripts/smoke/style-graph.mjs` + fixture 的 token 环境修正 | `npm run smoke` 从 7 项常红变为 6 个 case / 72 项断言全绿 |
| H2 引用解析缓存 | `features/collection/collection-reference-store.ts` | 10 个引用块 = 1 次 `resolve` + 1 次 `read` + 3 个事件订阅（原为 20 次 IPC / 30 个订阅），一次变更只补读一次 |
| H1 sandbox 恒定 | `custom-component-format.ts` 的 srcdoc 上报 + `custom-component-block.tsx` 的 message 通道 | `component-block-measure` 在真 Chrome 里验证：`sandbox` 恒为 `allow-scripts`，自适应高度按内容上报，外来窗口改不动高度 |
| NodeView React 边界 | `features/editor/extensions/frontmatter/frontmatter-image-values.ts` + `scripts/check-nodeview-react-roots.mjs` | 门禁：NodeView 模块禁止 import `react-dom/client`，其余命令式挂载必须在白名单里登记理由 |

**注意：O2 的形态与原计划不同。** 原文写的 `scroll-frame-budget.test.ts` 走 jsdom，而 jsdom 既没有布局也跑不了滚动合成，只能断言"scroll 回调里没有同步读布局"——那是一条几乎恒真的断言。改为在真 Chrome 里数 `getBoundingClientRect` / `clientWidth` 的调用次数与读写顺序后，断言变成可证伪的：把 `isEmbedSelfSync` 关掉，计数从 0 变 24；把 rAF 合并去掉，一批 50 次事件从 4 次读变 350 次。

复跑：

```bash
npm run smoke                                   # 含 editor-layout-reads / component-block-measure
npx vitest run app/flowix-web/features/collection/use-collection-reference.test.tsx
npx vitest run app/flowix-web/features/editor/extensions/custom-component/
npm run check:nodeview-roots
```

---

## 12. 执行记录（2026-12-02）：第 3 条，构建期样式作用域

### 实际情况比清单更糟一点

清单写「254 条规则里 218 条仍带守卫」。实测全仓是 **465 处手写守卫，分布在 10 个样式表**（editor.css 226、editor-table-presentation 77、editor-frontmatter 61、editor-attachment-link 40、editor-table-reorder 23、editor-table-layout 19、editor-note-reference 14、editor-code-block 3、workspace-shell 1、editor-video-embed 1；条数比选择器多，是因为有的选择器在祖先与目标两个复合上都挂了）。

更关键的是：**守它们的那道门禁当时是红的，而且没进 CI**。`scripts/check-agent-style-boundaries.mjs` 已经在用「选择器里出现 `.markdown-editor|.tiptap|.ProseMirror` 就必须在目标元素上排除会话表面」这条规则做检查，它抓到了 2 条漏抄（`.markdown-editor .slash-menu-query-active` 及其 `.is-empty::after`），但脚本只挂在 `npm run check:agent-style-boundaries` 上，CI 从不调用。于是「靠人复制的守卫 + 靠人记得跑的检查」两层都失效了 —— 和第 5 条的「永久红」是同一个病。

### 做法：把规则交给构建期

新增 `scripts/editor-css-scope.mjs`，把「哪个选择器需要守卫」写成一条可判定的规则，用 postcss 在构建期施加：

- 判据就是门禁已经在用的那条：选择器里出现 `.markdown-editor` / `.tiptap` / `.ProseMirror`。
- 守卫仍是 `:where(:not(.agent-conversation-surface, .agent-conversation-surface *))`，零特异性，级联不变。
- 目标复合选择器里已有别的 `:where(:not(...))`（如排除 `.table-reference-node`）时，把 Agent 参数**并进同一个** `:not()` —— 拆成两个 `:not()` 会把特异性抬起来。
- 伪元素（`::-webkit-media-controls`、`::selection`）之前插入，`.ProseMirror` 那种「长得像守卫但其实是后代选择器」的 `:where(*:not(x):not(y))` 不误并。

同一条变换接到四处，避免探针和产品走两条路：

| 入口 | 用在哪 |
| --- | --- |
| `postcss.config.js`（`editorScopePlugin`） | dev server 与生产构建 |
| `scripts/smoke/style-graph.mjs` | 冒烟探针的样式图 |
| `editorScopeEsbuildPlugin` | 三个浏览器探针（缩进 / 标签布局 / Agent 边界）的 esbuild 打包 |
| 直接调用 `applyEditorScope` | `editor.test.ts` / `editor-table-presentation.test.ts` 的选择器断言 |

然后删掉源码里全部 465 处手写守卫（其中 `body` 级 portal 上的 5 处是死守卫，直接删）。

### 等价性怎么证明的

迁移不是「看着差不多」，两种独立方式核对：

1. **逐选择器往返比对**（`strip` → `apply`）：以改动前的源码为基准，452 条编辑器选择器逐条还原：
   - **396 条逐字节一致**；
   - 43 条只差守卫在同一个复合选择器内的位置（`:hover:where(g)` ↔ `:where(g):hover`），复合选择器内简单选择器是合取，顺序不影响匹配与特异性；
   - 10 条是「祖先复合选择器上的守卫被目标守卫蕴含」（`pre:where(g) code:where(g)` → `pre code:where(g)`：`code` 不在会话表面内，其祖先 `pre` 必然也不在）；
   - 2 条是原本漏抄的（门禁抓到的那两条），这次被补上；
   - 1 条已有 `:not([data-type="taskList"])` 的守卫，Agent 参数并进同一个 `:not()`，参数顺序变了但集合相同。
2. **构建产物逐字节 diff**：分别用「改动前源码（带手写守卫）」和「改动后源码（构建期施加）」各跑一次 `npm run build`，把 `index-*.css` 做序列比对。差异集合与上面完全重合（守卫位置、被蕴含的祖先守卫、`:not()` 参数顺序、5 条 body portal 死守卫），声明部分逐字节相同（553,133 → 552,152 字节）。

### 门禁

`scripts/check-editor-scope.mjs`（已接入 `verify` 与 CI）守三件事：

1. 源码里不得再出现手写守卫（`grep` 级别，带行号）；
2. 变换自身正确：7 条边界用例逐条比对预期 + 幂等 + 去守卫是加守卫的逆运算 + 作用域判定要看穿 Vite 的 `?direct` 查询串（防御性：当前构建里没有查询串，但豁免判定不该依赖这一点）；
3. 没有样式表逃出作用域：任何带编辑器根类名的 `.css` 都必须被变换覆盖，豁免只能登记在 `EXEMPT_SHEETS` 里并写理由（当前只有 `pdf-print.css`，打印媒体）。

`editor.test.ts` 另加一条承重断言：把 Agent 参数从守卫里摘掉后，会话里的 `h1` 必然命中编辑器排版规则 —— 反证「排除是变换给的，不是选择器本来就匹配不上」。把 `applyEditorScope` 改成恒等，这条立即红。

### 复跑

```bash
npm run check:editor-scope        # 452 条选择器获得守卫，源码 0 条手写
npm run build                     # 产物里守卫齐全，bundle 预算不变
npm run smoke                     # 6 case / 72 断言
npx vitest run app/flowix-web/styles/
```

### 遗留

`npm run check:editor-tag-layout` 在本基线（d2b9bbed）上**本来就是红的**，与本次改动无关：探针 fixture 没有 import `editor-tokens.css`，`--editor-tag-background` 未定义（note 标签量到透明）；同时 fixture 断言「generic 标签 = `--document-tag-background`」，而本基线的 CSS 根本没有声明这个 token。也就是说这个探针和它检查的样式属于不同版本的约定。要修得先决定「generic 标签该用什么底色」，不是机械改动，故本轮不动，单独记一笔。
