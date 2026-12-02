// 布局读门禁：真 Chrome 布局下，对真实模块数「几何读取」而不是数毫秒。
//
// 为什么不是时间预算：耗时随机器、负载、缓存浮动，阈值只能靠考古（"上次是
// 8.2ms"）。这里断言的是**读写顺序**和**次数**——「一次样式写入之后是否出现
// 几何读取」是同机器无关的布尔事实，改动是否引入强制重排一目了然。
//
// 覆盖两条真实路径：
//   1. stable-caret  —— 嵌入块自写 inline style 不得触发光标重测（isEmbedSelfSync），
//                       以及不能反过来把编辑器自身的 style 变更也吞掉。
//   2. table-breakout —— 一批 resize 事件只允许一次同步、一次读；读必须全在写之前。
//
// 这两条正是 .build/perf-scroll 里三份未入库探针覆盖过、但没有任何门禁守住的路径。

import { Editor, Extension, Node as TiptapNode } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { StableCaret } from '@features/editor/extensions/stable-caret/stable-caret';
import { createTableBreakoutPlugin } from '@features/editor/extensions/table/table-breakout';
import { check, checkAsync, assert, assertEqual, installCrashGuard, report, sleep } from './harness.js';

installCrashGuard();

// ---------------------------------------------------------------- 仪器
// 读：getBoundingClientRect + 只读布局 getter。写：inline style 与 dataset。
// dirty 在每次帧回调开始时清空——帧与帧之间浏览器本来就要排版，那不是强制
// 重排；只有「同一帧回调内写完又读」才是本门禁要抓的东西。
let reads = 0;
let forcedReads = 0;
let writes = 0;
let dirty = false;

const READ_GETHERS = ['clientWidth', 'clientHeight', 'offsetWidth', 'offsetHeight', 'clientLeft', 'clientTop'];
const nativeDescriptors = new Map();
const countRead = (target) => {
  reads += 1;
  if (dirty) {
    forcedReads += 1;
    dirty = false;
  }
  return target;
};

const nativeGetRect = Element.prototype.getBoundingClientRect;
Element.prototype.getBoundingClientRect = function instrumentedGetRect() {
  countRead(this);
  return nativeGetRect.call(this);
};

for (const name of READ_GETHERS) {
  const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, name)
    // 个别属性挂在 HTMLElement 上
    ?? Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
  if (!descriptor?.get) continue;
  nativeDescriptors.set(name, descriptor);
  const owner = Object.getOwnPropertyDescriptor(Element.prototype, name) ? Element.prototype : HTMLElement.prototype;
  Object.defineProperty(owner, name, {
    configurable: true,
    enumerable: descriptor.enumerable,
    get() {
      countRead(this);
      return descriptor.get.call(this);
    },
  });
}

const nativeSetProperty = CSSStyleDeclaration.prototype.setProperty;
CSSStyleDeclaration.prototype.setProperty = function instrumentedSetProperty(...args) {
  writes += 1;
  dirty = true;
  return nativeSetProperty.apply(this, args);
};

const nativeRemoveProperty = CSSStyleDeclaration.prototype.removeProperty;
CSSStyleDeclaration.prototype.removeProperty = function instrumentedRemoveProperty(...args) {
  writes += 1;
  dirty = true;
  return nativeRemoveProperty.apply(this, args);
};

const nativeSetAttribute = Element.prototype.setAttribute;
Element.prototype.setAttribute = function instrumentedSetAttribute(name, ...rest) {
  if (name === 'style' || name === 'data-table-breakout') {
    writes += 1;
    dirty = true;
  }
  return nativeSetAttribute.call(this, name, ...rest);
};

// 帧边界清脏：requestAnimationFrame 的回调一律在干净状态进入。
const nativeRaf = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = (callback) => nativeRaf((timestamp) => {
  dirty = false;
  callback(timestamp);
});

const resetCounters = () => {
  reads = 0;
  forcedReads = 0;
  writes = 0;
  dirty = false;
};

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
const settle = async (frames = 2) => {
  for (let index = 0; index < frames; index += 1) await nextFrame();
};

// ---------------------------------------------------------------- 夹具
const paragraph = (text) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

// 复刻嵌入块的形态：原子 NodeView + contenteditable=false + 每帧自写 inline style。
const EmbedBlock = TiptapNode.create({
  name: 'embedBlock',
  group: 'block',
  atom: true,
  selectable: false,
  renderHTML: () => ['div', { class: 'table-reference-node', 'data-type': 'table-reference' }],
  addNodeView: () => () => {
    const dom = document.createElement('div');
    dom.className = 'table-reference-node';
    dom.dataset.type = 'table-reference';
    dom.contentEditable = 'false';
    // 高度固定：写入的自定义属性不影响布局，ResizeObserver 不会因此重排，
    // 于是这里量到的每一次光标重测都只能来自 mutation 通知本身。
    dom.innerHTML = '<div class="table-reference-node__content" style="height:80px">embed</div>';
    return { dom, ignoreMutation: () => true };
  },
});

function buildHost({ nestedReadOnly = false } = {}) {
  const outer = document.createElement('div');
  if (nestedReadOnly) {
    outer.className = 'agent-conversation-surface';
    outer.contentEditable = 'false';
  }
  outer.innerHTML = `
    <div class="markdown-editor" style="width:760px">
      <div class="editor-content-frame" style="height:520px">
        <div class="editor-content" style="height:520px;overflow-y:auto;position:relative">
          <div class="editor-document-body"></div>
        </div>
      </div>
    </div>`;
  document.body.append(outer);
  return {
    outer,
    host: outer.querySelector('.markdown-editor'),
    mount: outer.querySelector('.editor-document-body'),
    pane: outer.querySelector('.editor-content'),
  };
}

async function mountCaretEditor(options = {}) {
  const dom = buildHost(options);
  const editor = new Editor({
    element: dom.mount,
    extensions: [StarterKit, EmbedBlock, StableCaret],
    content: {
      type: 'doc',
      content: [
        paragraph('Head paragraph before the embed block.'),
        { type: 'embedBlock' },
        paragraph('Tail paragraph that holds the caret while the embed writes styles.'),
      ],
    },
  });
  const view = editor.view;
  view.dom.focus();
  // 光标落在 embed 之后的那段正文里：渲染不会走原子/代码块分支，必然测几何。
  const tail = view.dom.querySelectorAll('p')[1];
  const at = view.posAtDOM(tail, 0) + 1;
  editor.commands.setTextSelection(at);
  const measured = { renders: 0 };
  const nativeCoordsAtPos = view.coordsAtPos.bind(view);
  // 计数即判据；顺带留 2 条调用栈，失败时能直接看出是谁触发的那一次重测。
  measured.stacks = [];
  view.coordsAtPos = (pos, ...rest) => {
    measured.renders += 1;
    if (measured.stacks.length < 2) measured.stacks.push(new Error('caret render').stack);
    return nativeCoordsAtPos(pos, ...rest);
  };
  // 样式图里带 @font-face，字体加载完成会触发一次 loadingdone → schedule。
  // 不先 await fonts.ready，那一次重测会被算进「嵌入块自写样式」的账上。
  await document.fonts?.ready;
  await settle(2);
  return { ...dom, editor, view, measured, embed: view.dom.querySelector('.table-reference-node') };
}

// ------------------------------------------------- 1. 嵌入块自写样式不驱动光标
await checkAsync('embed self-sync does not schedule caret re-measurement', async () => {
  const { editor, view, measured, embed, outer } = await mountCaretEditor();
  await settle(3);
  assert(measured.renders > 0, 'Caret must measure at least once when the selection is placed');

  resetCounters();
  measured.renders = 0;
  const FRAMES = 24;
  for (let index = 0; index < FRAMES; index += 1) {
    await new Promise((resolve) => requestAnimationFrame(() => {
      // 与真实块一致：只写自己的 inline style，不改尺寸。
      embed.style.setProperty('--flowix-probe-nonlayout', `${index}`);
      resolve();
    }));
    await nextFrame();
  }
  assertEqual(
    measured.renders, 0,
    `An embed rewriting its own inline style must not re-measure the caret (${FRAMES} frames)\n`
      + measured.stacks.join('\n---\n'),
  );
  assertEqual(forcedReads, 0, 'Embed style writes must not be followed by a geometry read in the same frame');
  editor.destroy();
  outer.remove();
});

await checkAsync('editor-level style changes still re-measure the caret', async () => {
  const { editor, view, measured, outer } = await mountCaretEditor();
  await settle(3);
  resetCounters();
  measured.renders = 0;
  // 写在编辑器根节点上的样式：既不是嵌入块自同步，也不是 class 切换，
  // 必须照旧触发一次重测，否则字号/缩进变化时光标会停在旧位置。
  view.dom.style.setProperty('--flowix-probe-root', '1');
  await settle(2);
  assert(measured.renders >= 1, 'A style change on the editor root must re-measure the caret');
  editor.destroy();
  outer.remove();
});

await checkAsync('read-only ancestor does not swallow editor style changes', async () => {
  const { editor, view, measured, outer } = await mountCaretEditor({ nestedReadOnly: true });
  await settle(3);
  resetCounters();
  measured.renders = 0;
  // isEmbedSelfSync 的注释点明了这个坑：closest() 会走到 view.dom 之外，
  // 把外面那层 contenteditable=false 当成嵌入块，于是整篇文档的样式变更
  // 都被吞掉。这条断言就是那行边界判断的守卫。
  view.dom.style.setProperty('--flowix-probe-root', '2');
  await settle(2);
  assert(measured.renders >= 1, 'Read-only ancestors must not be mistaken for the embed being synced');
  editor.destroy();
  outer.remove();
});

await checkAsync('a burst of triggers coalesces into one caret measurement', async () => {
  const { editor, view, measured, outer } = await mountCaretEditor();
  await settle(3);
  resetCounters();
  measured.renders = 0;
  const BURST = 50;
  for (let index = 0; index < BURST; index += 1) window.dispatchEvent(new Event('scroll'));
  await settle(3);
  assertEqual(measured.renders, 1, `${BURST} scroll events in one task must produce a single measurement`);
  editor.destroy();
  outer.remove();
});

// ------------------------------------------- 2. 表格 breakout：一批事件一次读
// table-breakout 导出的是裸 ProseMirror Plugin（生产侧由 table-plugin 挂载），
// 这里包一层 Extension 才能进 Editor 的 extensions 数组。
const TableBreakout = Extension.create({
  name: 'tableBreakoutProbe',
  addProseMirrorPlugins: () => [createTableBreakoutPlugin()],
});

function buildBreakoutEditor() {
  const dom = buildHost();
  const editor = new Editor({
    element: dom.mount,
    extensions: [StarterKit, TableBreakout],
    content: {
      type: 'doc',
      content: [
        paragraph('Before the table.'),
        {
          type: 'table',
          content: [0, 1].map((row) => ({
            type: 'tableRow',
            content: [0, 1].map((column) => ({
              type: row === 0 ? 'tableHeader' : 'tableCell',
              content: [paragraph(`Cell ${row}:${column}`)],
            })),
          })),
        },
        paragraph('After the table.'),
      ],
    },
  });
  return { ...dom, editor };
}

await checkAsync('resize burst reads geometry once and never after a write', async () => {
  const { editor, outer } = buildBreakoutEditor();
  await settle(3);
  const BURST = 50;
  for (let index = 0; index < BURST; index += 1) window.dispatchEvent(new Event('resize'));
  await settle(3);

  resetCounters();
  for (let index = 0; index < BURST; index += 1) window.dispatchEvent(new Event('resize'));
  await settle(3);

  // 一次同步的读点是固定的：pane.clientWidth、编辑器根 rect、pane rect、
  // 根 clientWidth（content-width 换算）、以及 computedStyle。与事件数无关。
  assert(
    reads <= 8,
    `${BURST} resize events must not multiply geometry reads (got ${reads})`,
  );
  assert(reads >= 1, 'The breakout sync must actually run');
  assertEqual(forcedReads, 0, 'Breakout sync must finish all reads before it writes styles');

  // 值没变就不该再写：settled 状态下的第二批事件应产生 0 次写入。
  resetCounters();
  for (let index = 0; index < BURST; index += 1) window.dispatchEvent(new Event('resize'));
  await settle(3);
  assertEqual(writes, 0, 'Unchanged geometry must not rewrite the breakout variables');
  editor.destroy();
  outer.remove();
});

await sleep(10);
report();
