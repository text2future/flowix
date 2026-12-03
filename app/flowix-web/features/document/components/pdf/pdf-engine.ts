import type { PDFDocumentProxy, PDFPageProxy, PageViewport } from 'pdfjs-dist';
import pdfWorkerSource from 'pdfjs-dist/build/pdf.worker.min.mjs?raw';

/**
 * PDF.js 运行环境。
 *
 * 打包后的 WKWebView 用 `asset:` 自定义协议加载页面：`fetch()` 与非 http(s)
 * 模块导入都会被拒。因此：
 * - worker 用 `?raw` 打进 chunk，再从 blob URL 起 module worker，不依赖 asset 协议；
 * - CMap 用 `?inline` 编成 data URI 随包加载，PDF.js 通过自定义
 *   `BinaryDataFactory` 拿字节，不发起任何网络请求。
 * 代价是 PDF chunk 变大，但只在真正打开 PDF 时下载。
 */

type PdfModule = typeof import('pdfjs-dist');

let modulePromise: Promise<PdfModule> | null = null;
let workerUrl: string | null = null;

function pdfModule(): Promise<PdfModule> {
  modulePromise ??= import('pdfjs-dist');
  return modulePromise;
}

function getWorkerUrl(source: string): string {
  workerUrl ??= URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  return workerUrl;
}

const CMAP_LOADERS = import.meta.glob<string>(
  '../../../../../../node_modules/pdfjs-dist/cmaps/*.bcmap',
  { query: '?inline', import: 'default' },
);

const CMAP_LOADERS_BY_NAME = new Map(Object.entries(CMAP_LOADERS).map(([path, load]) => [
  path.split('/').pop() ?? path,
  load,
]));

const cmapCache = new Map<string, Promise<Uint8Array>>();

function decodeBase64(value: string): Uint8Array {
  const binary = window.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** `?inline` 产出 `data:...;base64,xxx`，这里直接解码，不经过 fetch。 */
function dataUriToBytes(dataUri: string): Uint8Array {
  const comma = dataUri.indexOf(',');
  if (comma === -1) return new Uint8Array();
  const meta = dataUri.slice(0, comma);
  const payload = dataUri.slice(comma + 1);
  if (!meta.includes(';base64')) return new TextEncoder().encode(decodeURIComponent(payload));
  return decodeBase64(payload);
}

function loadCMap(filename: string): Promise<Uint8Array> {
  const cached = cmapCache.get(filename);
  if (cached) return cached;
  const loader = CMAP_LOADERS_BY_NAME.get(filename);
  if (!loader) return Promise.reject(new Error(`PDF_CMAP_MISSING: ${filename}`));
  const pending = loader().then(dataUriToBytes);
  cmapCache.set(filename, pending);
  return pending;
}

/**
 * PDF.js 在主线程读取 CMap / 标准字体 / wasm 的入口。当前只提供 CMap：
 * 标准字体走 `useSystemFonts`，wasm 解码在 `useWasm: false` 下走 JS 回退。
 */
class FlowixBinaryDataFactory {
  async fetch({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    if (kind === 'cMapUrl') return loadCMap(filename);
    throw new Error(`PDF_BINARY_UNSUPPORTED: ${kind}`);
  }
}

export interface PdfDocumentHandle {
  doc: PDFDocumentProxy;
  pageCount: number;
  /** 首页在 scale=1 下的尺寸，供「适合宽度」和估算页高使用。 */
  firstPageSize: { width: number; height: number };
  destroy: () => void;
}

function readFirstPageSize(doc: PDFDocumentProxy): Promise<{ width: number; height: number }> {
  return doc.getPage(1).then((page) => {
    const viewport = page.getViewport({ scale: 1 });
    return { width: viewport.width, height: viewport.height };
  });
}

export async function openPdfDocument(data: Uint8Array): Promise<PdfDocumentHandle> {
  const pdfjs = await pdfModule();
  const port = new Worker(getWorkerUrl(pdfWorkerSource), { type: 'module' });
  // pdf.js 生成的类型把 `port` 标成 null（d.ts 生成器缺陷），运行时接受 Worker。
  const worker = new pdfjs.PDFWorker({ port: port as unknown as null });
  const loadingTask = pdfjs.getDocument({
    data,
    worker,
    cMapUrl: 'cmaps/',
    cMapPacked: true,
    useSystemFonts: true,
    useWasm: false,
    useWorkerFetch: false,
    BinaryDataFactory: FlowixBinaryDataFactory,
    isOffscreenCanvasSupported: false,
  });
  try {
    const doc = await loadingTask.promise;
    const pageCount = doc.numPages;
    const firstPageSize = await readFirstPageSize(doc);
    let destroyed = false;
    return {
      doc,
      pageCount,
      firstPageSize,
      destroy: () => {
        if (destroyed) return;
        destroyed = true;
        void loadingTask.destroy().catch(() => undefined);
        port.terminate();
      },
    };
  } catch (error) {
    void loadingTask.destroy().catch(() => undefined);
    port.terminate();
    throw error;
  }
}

/** 把 IPC 回传的 base64 转成 PDF.js 能接受的字节。 */
export function decodePdfPayload(encoded: string): Uint8Array {
  return decodeBase64(encoded);
}

/**
 * 在给定容器里排一层可选择的文本。
 *
 * 刻意不把 `TextLayer` 从渲染模块顶层 import：PDF.js 是体积最大、平台相关
 * 依赖最多的第三方包，只要它在模块初始化阶段失败（worker/chunk 加载失败、
 * WebView 不支持某个新 API），整块 PDF 渲染器 chunk 就会在 import 阶段抛错，
 * 直接击穿到错误边界，用户只看到「发生了意外错误」。走这里的动态模块句柄，
 * 失败会落进调用方的 catch，降级成单页「渲染失败」。
 */
export async function renderPdfTextLayer(
  page: PDFPageProxy,
  container: HTMLElement,
  viewport: PageViewport,
): Promise<{ cancel: () => void }> {
  const pdfjs = await pdfModule();
  const layer = new pdfjs.TextLayer({
    textContentSource: page.streamTextContent(),
    container,
    viewport,
  });
  await layer.render();
  return layer;
}
