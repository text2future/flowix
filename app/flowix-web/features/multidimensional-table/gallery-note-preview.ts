import type { JSONContent } from '@tiptap/core';
import { files } from '@platform/tauri/client';

const WIDTH = 400;
const HEIGHT = 480;
const MAX_NODES = 250;
const MAX_CACHE_ENTRIES = 128;
const MAX_IMAGE_CHARACTERS = 512 * 1024;
const CACHE_NAME = 'flowix-gallery-note-preview-v1';
const PREVIEW_RENDER_VERSION = 7;
const typographyDefaults = {
  '--editor-font-size': '16px',
  '--editor-line-height': '1.8',
  '--editor-font-family': 'var(--font-sans)',
  '--code-font-family': 'ui-monospace, monospace',
  '--code-font-size': '14px',
  '--code-line-height': '1.8',
};
const JOB_TIMEOUT_MS = 10000;
const memory = new Map<string, string>();
type Job = { key: string; path: string; notebook: string; cancelled: boolean; cancelWaiters: Set<() => void>; resolve: (value: string | null) => void };
const queue: Job[] = [];
let running = false;

function cacheKey(path: string, notebook: string, modified: number, dark: boolean, theme: string, typography: typeof typographyDefaults): string {
  return JSON.stringify([path, notebook, modified, dark, theme, typography, PREVIEW_RENDER_VERSION]);
}

function remember(key: string, image: string) {
  memory.delete(key);
  memory.set(key, image);
  if (memory.size > MAX_CACHE_ENTRIES) memory.delete(memory.keys().next().value!);
}

async function cacheRequest(key: string): Promise<Request> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  const hash = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
  return new Request(`https://flowix-preview.invalid/${hash}`);
}

async function readCache(key: string): Promise<string | null> {
  try {
    const cache = await caches.open(CACHE_NAME);
    return await (await cache.match(await cacheRequest(key)))?.text() ?? null;
  } catch { return null; }
}

async function writeCache(key: string, image: string): Promise<void> {
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(await cacheRequest(key), new Response(image));
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_CACHE_ENTRIES)).map((key) => cache.delete(key)));
  } catch { /* Memory cache remains available when persistent storage is unavailable. */ }
}

// A stalled IPC, cache operation or renderer must not hold the shared queue forever.
function bounded<T>(job: Job, operation: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    if (job.cancelled) { reject(new Error('Preview cancelled')); return; }
    const finish = () => { clearTimeout(timer); job.cancelWaiters.delete(cancel); };
    const cancel = () => { finish(); reject(new Error('Preview cancelled')); };
    const timer = window.setTimeout(() => { finish(); reject(new Error('Preview timed out')); }, JOB_TIMEOUT_MS);
    job.cancelWaiters.add(cancel);
    operation.then((value) => { finish(); resolve(value); }, (error: unknown) => { finish(); reject(error); });
  });
}

function appendNode(parent: HTMLElement, node: JSONContent, budget: { remaining: number }): void {
  const doc = parent.ownerDocument;
  if (--budget.remaining < 0) return;
  if (node.type === 'text') {
    let current: Node = doc.createTextNode(node.text ?? '');
    for (const mark of node.marks ?? []) {
      const tag = mark.type === 'bold' ? 'strong' : mark.type === 'italic' ? 'em'
        : mark.type === 'strike' ? 's' : mark.type === 'code' ? 'code' : mark.type === 'underline' ? 'u' : mark.type === 'link' ? 'a' : null;
      if (tag) { const wrapper = doc.createElement(tag); wrapper.append(current); current = wrapper; }
    }
    parent.append(current);
    return;
  }
  if (node.type === 'noteReference') {
    const title = node.attrs?.title || node.attrs?.linkTarget || node.attrs?.relativePath;
    if (typeof title === 'string') parent.append(doc.createTextNode(title));
    return;
  }
  if (node.type === 'hardBreak') { parent.append(doc.createElement('br')); return; }
  if (node.type === 'codeBlock') {
    const block = doc.createElement('div');
    block.className = 'code-block-wrapper';
    if (node.attrs?.language) {
      const header = doc.createElement('div');
      header.className = 'code-block-header';
      const language = doc.createElement('span');
      language.className = 'code-block-language-selector';
      language.textContent = node.attrs.language;
      header.append(language);
      block.append(header);
    }
    const pre = doc.createElement('pre');
    pre.className = 'code-block-editor';
    const code = doc.createElement('code');
    code.className = 'code-block-content';
    for (const child of node.content ?? []) appendNode(code, child, budget);
    pre.append(code);
    block.append(pre);
    parent.append(block);
    return;
  }
  const tags: Record<string, string> = { paragraph: 'p', bulletList: 'ul', orderedList: 'ol', listItem: 'li',
    taskList: 'ul', taskItem: 'li', blockquote: 'blockquote', horizontalRule: 'hr',
    table: 'table', tableRow: 'tr', tableCell: 'td', tableHeader: 'th' };
  const tag = node.type === 'heading' ? `h${Math.max(1, Math.min(6, Number(node.attrs?.level) || 1))}` : tags[node.type ?? ''];
  if (!tag) {
    for (const child of node.content ?? []) appendNode(parent, child, budget);
    return;
  }
  const element = doc.createElement(tag);
  if (tag === 'table') {
    // Fixed-layout tables ignore cell min-width. Crop extra columns at the preview edge.
    element.style.minWidth = `${(node.content?.[0]?.content?.length ?? 0) * 5}rem`;
  }
  if (tag === 'td' || tag === 'th') {
    const align = node.attrs?.align;
    if (align === 'left' || align === 'right' || align === 'center') element.style.textAlign = align;
  }
  if (node.type === 'taskList') element.dataset.type = 'taskList';
  if (node.type === 'orderedList') element.setAttribute('start', String(node.attrs?.start ?? 1));
  if (tag === 'ul' || tag === 'ol') {
    const previous = parent.lastElementChild;
    if (previous?.matches('ul,ol')) previous.setAttribute('data-editor-list-tail-gap', 'true');
    if (parent.closest('li')) element.dataset.editorListTailGap = 'true';
  }
  let content = element;
  if (node.type === 'taskItem') {
    element.dataset.checked = String(Boolean(node.attrs?.checked));
    // html2canvas cannot capture the editor's masked checkbox. Draw a static tick.
    const box = doc.createElement('span');
    box.className = 'preview-checkbox';
    if (node.attrs?.checked) box.append(doc.createElement('span'));
    content = doc.createElement('div');
    element.append(box, content);
  }
  for (const child of node.content ?? []) appendNode(content, child, budget);
  if (tag === 'table') {
    const viewport = doc.createElement('div');
    viewport.style.overflow = 'hidden';
    viewport.append(element);
    parent.append(viewport);
  } else {
    parent.append(element);
  }
}

// Resolve the active editor tokens in the host document. html2canvas cannot
// parse modern color functions, so convert those through the browser canvas.
function editorColors(dark: boolean) {
  const holder = document.createElement('span');
  holder.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none';
  const probe = document.createElement('span');
  holder.append(probe);
  document.body.append(holder);
  const fallbackForeground = dark ? '#e9e9e9' : '#222222';
  let context: CanvasRenderingContext2D | null | undefined;
  const color = (variable: string, fallback: string) => {
    probe.style.color = variable.startsWith('--') ? `var(${variable}, ${fallback})` : variable;
    const value = getComputedStyle(probe).color || fallback;
    if (!/^(oklch|oklab|lab|lch|color|color-mix)\(/i.test(value)) return value;
    try {
      context ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      if (!context) return fallback;
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
      return `rgba(${r}, ${g}, ${b}, ${a / 255})`;
    } catch { return fallback; }
  };
  try {
    const foreground = color('--editor-foreground', fallbackForeground);
    holder.style.color = foreground;
    const border = color('--editor-border', dark ? '#464646' : '#dedede');
    return {
      background: color('--editor-surface', dark ? '#202020' : '#ffffff'),
      foreground,
      surface: color('--editor-code-block-background', dark ? '#303030' : '#f2f2f2'),
      codeText: color('--editor-code-shiki-foreground', foreground),
      codeBorder: color('--editor-code-block-border', border),
      inlineText: color('--editor-code-inline-foreground', foreground),
      inlineBorder: color('--editor-code-inline-border', border),
      inlineBackground: color('--editor-code-inline-background', 'transparent'),
      rule: color('--editor-horizontal-rule', border),
      link: color('--editor-link-foreground', foreground),
      brand: color('--editor-brand', foreground),
      quoteText: color('--editor-quote-foreground', foreground),
      quoteBorder: color('--editor-quote-border', border),
      muted: color('--editor-muted-foreground', foreground),
      tableEdge: color('--editor-table-default-edge', border),
      tableHeader: color('color-mix(in srgb, var(--editor-table-header-background, #888) var(--editor-table-header-fill-opacity, 32%), transparent)', 'transparent'),
      headings: Array.from({ length: 6 }, (_, index) => color(`--editor-heading-${index + 1}-foreground`, foreground)),
    };
  } finally { holder.remove(); }
}

async function render(job: Job): Promise<string | null> {
  const content = await bounded(job, files.readNotePreviewPrefix(job.path, job.notebook));
  if (!content?.trim() || job.cancelled) return null;
  const [{ parseNotePreview }, { default: html2canvas }, { default: editorStyles }, { default: codeStyles }, { default: tableStyles }] = await bounded(job, Promise.all([
    import('./gallery-note-preview-parser'), import('html2canvas'), import('@/styles/editor.css?inline'),
    import('@/styles/editor-code-block.css?inline'), import('@/styles/editor-table-presentation.css?inline'),
  ]));
  if (job.cancelled) return null;
  const parsed = parseNotePreview(content);
  const dark = JSON.parse(job.key)[3] as boolean;
  // html2canvas clones its owner document. Give it a tiny isolated document,
  // rather than cloning the whole workspace for every preview.
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.tabIndex = -1;
  frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${WIDTH}px;height:${HEIGHT}px;border:0;pointer-events:none`;
  document.body.append(frame);
  try {
    const doc = frame.contentDocument;
    if (!doc) return null;
    const colors = editorColors(dark);
    const { background, foreground, surface, headings } = colors;
    const typography = JSON.parse(job.key)[5] as typeof typographyDefaults;
    const editorStyle = doc.createElement('style');
    editorStyle.textContent = [editorStyles, codeStyles, tableStyles].join('\n');
    doc.head.append(editorStyle);
    const style = doc.createElement('style');
    style.textContent = `*{box-sizing:border-box}html,body{margin:0;background:${background};color:${foreground}}
      .preview{width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;padding:28px 32px;font:16px/1.8 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;overflow-wrap:anywhere}
      p,blockquote,pre{margin:0 0 10.368px}h1,h2,h3,h4,h5,h6{line-height:1.3;margin:0;padding-bottom:10.368px;font-weight:600;white-space:pre-wrap}
      h1{font-size:1.8em;padding-top:1.2rem}h2{font-size:1.5em;padding-top:.9rem}h3{font-size:1.2em;padding-top:.8rem}h4{font-size:1.05em;padding-top:.2rem}
      ul,ol{margin:0;padding:0 0 10px 24px}li p{margin:0}blockquote{padding-left:16px;border-left:3px solid #999}
      /* html2canvas paints a fragmented inline border as one bounding rectangle. */
      .preview code:not(pre code){display:inline-block;max-width:100%;line-height:1.35;vertical-align:baseline}
      .preview li{white-space:normal}
      .preview li p,.preview blockquote p,.preview :is(td,th) p{white-space:pre-wrap}
      .preview blockquote p:last-child{margin-bottom:0}
      .preview li[data-checked]{min-height:1lh}
      .preview li[data-checked]>div{min-width:0}
      .preview .preview-checkbox{flex:none;width:16px;height:16px;margin-top:calc(.5lh - 8px);
        border:1px solid var(--editor-brand);border-radius:6px;position:relative}
      .preview [data-checked="true"]>.preview-checkbox{border-color:var(--editor-muted-foreground)}
      .preview-checkbox>span{position:absolute;left:5px;top:2px;width:5px;height:9px;
        border:solid var(--editor-muted-foreground);border-width:0 2px 2px 0;transform:rotate(45deg)}
      .preview table{font:inherit;color:inherit}
      .preview th{background:${colors.tableHeader} !important}
      .preview :is(td,th) p{margin:0;overflow-wrap:anywhere}
      .preview a{text-decoration:none}`;
    doc.head.append(style);
    const wrapper = doc.createElement('div');
    wrapper.className = 'markdown-editor';
    wrapper.style.cssText = `width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;background:${background};color:${foreground};
      --font-sans:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
      --editor-foreground:${foreground};--editor-strong-foreground:${foreground};--editor-emphasis-foreground:${foreground};
      ${headings.map((color, index) => `--editor-heading-${index + 1}-foreground:${color};`).join('')}
      --editor-horizontal-rule:${colors.rule};--editor-link-foreground:${colors.link};
      --editor-brand:${colors.brand};--editor-quote-foreground:${colors.quoteText};--editor-quote-border:${colors.quoteBorder};--editor-code-inline-foreground:${colors.inlineText};
      --editor-muted-foreground:${colors.muted};--editor-code-shiki-foreground:${colors.codeText};
      --editor-table-default-edge:${colors.tableEdge};
      --editor-code-inline-border:${colors.inlineBorder};--editor-code-inline-background:${colors.inlineBackground};
      --editor-code-block-background:${surface};--editor-code-block-border:${colors.codeBorder}`;
    for (const [name, value] of Object.entries(typography)) wrapper.style.setProperty(name, value);
    const body = doc.createElement('div');
    body.className = 'preview tiptap ProseMirror';
    body.style.cssText = `width:${WIDTH}px;height:${HEIGHT}px;min-height:0;padding:28px 32px;overflow:hidden;color:${foreground}`;
    const budget = { remaining: MAX_NODES };
    for (const child of parsed.content ?? []) appendNode(body, child, budget);
    if (!body.hasChildNodes() || job.cancelled) return null;
    wrapper.append(body);
    doc.body.append(wrapper);
    // Keep drawing and layout in the same font environment. A host canvas may
    // use web fonts unavailable in the iframe, overlapping adjacent text runs.
    const target = doc.createElement('canvas');
    target.width = WIDTH;
    target.height = HEIGHT;
    const canvas = await bounded(job, html2canvas(wrapper, { canvas: target, width: WIDTH, height: HEIGHT, scale: 1, logging: false,
      backgroundColor: background, useCORS: false, allowTaint: false }));
    const image = canvas.toDataURL('image/webp', 0.72);
    return job.cancelled || image.length > MAX_IMAGE_CHARACTERS ? null : image;
  } finally { frame.remove(); }
}

function pump(): void {
  if (running) return;
  const job = queue.shift();
  if (!job) return;
  if (job.cancelled) { job.resolve(null); pump(); return; }
  running = true;
  void (async () => {
    const cached = memory.get(job.key) ?? await bounded(job, readCache(job.key));
    if (job.cancelled) return null;
    const image = cached ?? await render(job);
    if (image && !job.cancelled) {
      remember(job.key, image);
      if (!cached) await bounded(job, writeCache(job.key, image));
    }
    return job.cancelled ? null : image;
  })().catch(() => null).then(job.resolve).finally(() => {
    running = false;
    if (queue.length) window.setTimeout(pump, 80);
  });
}

export function requestGalleryNotePreview(path: string, notebook: string, modified: number): { promise: Promise<string | null>; cancel: () => void } {
  const dark = document.documentElement.style.colorScheme === 'dark';
  const style = getComputedStyle(document.documentElement);
  const typography = { ...typographyDefaults };
  for (const name of Object.keys(typography) as (keyof typeof typographyDefaults)[]) {
    typography[name] = style.getPropertyValue(name).trim() || typography[name];
  }
  const key = cacheKey(path, notebook, modified, dark, document.documentElement.dataset.theme ?? 'default', typography);
  const cached = memory.get(key);
  if (cached !== undefined) {
    remember(key, cached);
    let cancelled = false;
    return {
      promise: Promise.resolve().then(() => cancelled ? null : cached),
      cancel: () => { cancelled = true; },
    };
  }
  let resolve!: (value: string | null) => void;
  const promise = new Promise<string | null>((done) => { resolve = done; });
  const job: Job = { key, path, notebook, resolve, cancelled: false, cancelWaiters: new Set() };
  queue.push(job);
  pump();
  return { promise, cancel: () => {
    if (job.cancelled) return;
    job.cancelled = true;
    for (const cancelWaiter of job.cancelWaiters) cancelWaiter();
    const index = queue.indexOf(job);
    if (index >= 0) { queue.splice(index, 1); job.resolve(null); }
  } };
}
