// 组件块测高门禁：真实浏览器里跑 postMessage 上报链路。
//
// jsdom 跑不了 srcdoc 内的脚本，也量不出布局，所以「沙箱里自测高度 → 上报 →
// 父窗口改 iframe 高度」这条链只有真 Chrome 能证。它同时守住 sandbox 恒定：
// 无论作者有没有写 data-flowix-preview-height，属性值都必须一样。

import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { CustomComponentBlock } from '@features/editor/extensions/custom-component/custom-component-block';
import { checkAsync, assert, assertEqual, installCrashGuard, report, sleep } from './harness.js';

installCrashGuard();

const host = document.createElement('div');
host.className = 'markdown-editor';
host.style.cssText = 'width:760px';
host.innerHTML = '<div class="editor-content-frame"><div class="editor-content"><div class="editor-document-body"></div></div></div>';
document.body.append(host);

const content = (html) => ({
  type: 'doc',
  content: [{ type: 'customComponentBlock', attrs: { id: 'probe', name: 'Probe', version: 1, html } }, { type: 'paragraph' }],
});

const seen = [];
window.addEventListener('message', (event) => { seen.push({ t: event.data && event.data.type, h: event.data && event.data.height }); });

const editor = new Editor({
  element: host.querySelector('.editor-document-body'),
  extensions: [StarterKit, CustomComponentBlock],
  content: content('<div style="height:480px;background:#eee">tall</div>'),
});
const preview = () => host.querySelector('.custom-component-block__preview');

// 等 iframe 文档自己把高度报上来。轮询而不是固定 sleep：字体就绪与文档解析
// 的相对顺序不保证，固定等待只会变成偶发失败。
const waitForHeight = async (timeoutMs = 3000) => {
  const started = performance.now();
  while (performance.now() - started < timeoutMs) {
    const frame = preview();
    const height = frame ? Number.parseFloat(frame.style.height) : Number.NaN;
    if (frame && frame.style.visibility !== 'hidden' && Number.isFinite(height) && height !== 256) return height;
    await sleep(16);
  }
  return null;
};

await checkAsync('a sandboxed preview reports its own height through postMessage', async () => {

  const height = await waitForHeight();
  assert(height !== null, `The auto-height preview never reported a height (got ${preview()?.style.height})`);
  // 内容 480px + body 上下各 8px 内边距。
  assert(Math.abs(height - 496) <= 2, `Reported height should follow the content (got ${height})`);
  assertEqual(preview().style.visibility, '', 'The preview becomes visible once it is measured');
});

await checkAsync('the sandbox attribute does not depend on component data', async () => {
  const auto = preview().getAttribute('sandbox');
  assertEqual(auto, 'allow-scripts', 'Auto-height preview sandbox');
  editor.commands.setContent(content('<div data-flowix-preview-height="300" style="height:300px">fixed</div>'));
  await sleep(120);
  const fixed = preview();
  assertEqual(fixed.getAttribute('sandbox'), 'allow-scripts', 'Fixed-height preview sandbox');
  assertEqual(fixed.getAttribute('sandbox'), auto, 'Both branches share one sandbox value');
  assertEqual(fixed.style.height, '300px', 'A declared hint still wins without measuring');
});

await checkAsync('a foreign window cannot set the preview height', async () => {
  editor.commands.setContent(content('<div style="height:480px;background:#eee">tall</div>'));
  const height = await waitForHeight();
  assert(height !== null, `The preview must be measured before the spoofing attempt (got ${preview()?.style.height} opacity=${preview()?.style.opacity} seen=${JSON.stringify(seen)})`);
  const before = preview().style.height;
  window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'flowix:component-height', height: 12 },
    source: window,
  }));
  await sleep(32);
  assertEqual(preview().style.height, before, 'Only the preview frame itself may change its height');
});

report();
