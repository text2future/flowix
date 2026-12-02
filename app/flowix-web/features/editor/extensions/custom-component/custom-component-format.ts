export interface CustomComponent {
  id: string;
  name: string;
  version: number;
  html: string;
}

export interface NotebookCustomComponent extends CustomComponent {
  formatVersion: number;
}

const COMPONENT_HEADER = /^<!--[ \t]*flowix:component[ \t]+(\{[^\r\n]*\})[ \t]*-->\r?\n/;
const MAX_COMPONENT_BYTES = 64 * 1024;

export function parseNotebookComponent(source: string): NotebookCustomComponent | null {
  const match = COMPONENT_HEADER.exec(source);
  if (!match) return null;
  try {
    const metadata = JSON.parse(match[1]) as Record<string, unknown>;
    const html = source.slice(match[0].length).trim();
    if (metadata.formatVersion !== 1 || typeof metadata.id !== 'string' || !metadata.id
      || typeof metadata.name !== 'string' || !metadata.name.trim()
      || typeof metadata.version !== 'number' || !Number.isFinite(metadata.version)
      || !html || new TextEncoder().encode(html).byteLength > MAX_COMPONENT_BYTES) return null;
    return {
      formatVersion: metadata.formatVersion,
      id: metadata.id,
      name: metadata.name,
      version: metadata.version,
      html,
    };
  } catch {
    return null;
  }
}

export function normalizeCustomComponent(value: unknown): CustomComponent | null {
  if (!value || typeof value !== 'object') return null;
  const candidate = value as Record<string, unknown>;
  if (typeof candidate.id !== 'string' || typeof candidate.name !== 'string'
    || typeof candidate.html !== 'string' || typeof candidate.version !== 'number'
    || !Number.isFinite(candidate.version) || !candidate.id || !candidate.name.trim()
    || !candidate.html.trim() || new TextEncoder().encode(candidate.html).byteLength > MAX_COMPONENT_BYTES) return null;
  return {
    id: candidate.id,
    name: candidate.name,
    version: candidate.version,
    html: candidate.html,
  };
}

export function encodeComponentPayload(component: CustomComponent): string {
  const bytes = new TextEncoder().encode(JSON.stringify(component));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function decodeComponentPayload(encoded: string): CustomComponent | null {
  try {
    const binary = atob(encoded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return normalizeCustomComponent(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

export function componentPreviewDocument(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0;min-height:100%;overflow:hidden;}body{box-sizing:border-box;padding:8px;}</style></head><body>${html}</body></html>`;
}

/**
 * 自适应高度预览往父窗口上报自身内容高度的消息类型。
 *
 * 预览 iframe 恒为不透明源（`sandbox="allow-scripts"`，不含 `allow-same-origin`），
 * 父窗口拿不到 `contentDocument`，所以高度只能由文档自己量好再 postMessage 出来。
 * 父侧必须校验 `event.source === iframe.contentWindow`，否则任何嵌入页面都能冒充。
 */
export const COMPONENT_HEIGHT_MESSAGE = 'flowix:component-height';

/**
 * 自适应高度预览：内容自然撑开，高度由内联脚本测量后上报。
 *
 * 测量脚本只做三件事——量根节点、跟 ResizeObserver、字体就绪后补一次；
 * 不碰父窗口的任何状态，消息体里只有一个数字。
 *
 * 调度用 setTimeout 而不是 requestAnimationFrame：预览在测到高度之前是
 * `opacity: 0`，而 Chrome 对不绘制的 iframe 会停掉 rAF —— 用 rAF 排队会卡死成
 * 「隐藏等测量、测量等下一帧、下一帧永不发生」。定时器不受渲染节流。
 *
 * 内容盒高度为 0 时一律不报：文档刚开始解析、布局还没跑时量到的是 0，
 * 报上去就是一个只有内边距的假高度。等 ResizeObserver / load 再补。
 */
export function componentAutoHeightDocument(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0;padding:0;}html{overflow:hidden;}body{display:flow-root;box-sizing:border-box;padding:8px;}</style></head><body><div data-flowix-component-content style="display:flow-root">${html}</div><script>
(function () {
  var root = document.querySelector('[data-flowix-component-content]');
  if (!root) return;
  var last = -1;
  var measure = function () {
    var body = document.body;
    if (!body || !root.isConnected) return;
    // 自然内容盒，而不是 iframe 视口：这样预览既能长高也能缩回。
    var content = Math.max(root.getBoundingClientRect().height, root.scrollHeight);
    if (!(content > 0)) return;
    var style = getComputedStyle(body);
    var padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    var height = Math.ceil(content + padding);
    if (!isFinite(height) || height < 1) return;
    height = Math.min(4096, height);
    if (height === last) return;
    last = height;
    try { parent.postMessage({ type: '${COMPONENT_HEIGHT_MESSAGE}', height: height }, '*'); } catch (error) {}
  };
  var queued = false;
  var schedule = function () {
    if (queued) return;
    queued = true;
    setTimeout(function () { queued = false; measure(); }, 0);
  };
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(schedule).observe(root);
  window.addEventListener('resize', schedule);
  window.addEventListener('load', schedule);
  document.addEventListener('load', schedule, true);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule, schedule);
  if (document.readyState === 'complete') schedule();
  else window.addEventListener('load', schedule);
})();
</script></body></html>`;
}

export function getComponentPreviewHeight(html: string): number | null {
  const heightHint = /data-flowix-preview-height\s*=\s*["']?(\d{1,4})/i.exec(html);
  return heightHint ? Math.max(160, Math.min(960, Number(heightHint[1]))) : null;
}
