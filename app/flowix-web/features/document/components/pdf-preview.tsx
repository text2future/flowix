'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  AlertCircle, ArrowLeftRight, ChevronDown, ChevronUp, Highlighter,
  LayoutGrid, LoaderCircle, MessageSquarePlus, Minus, PanelLeft, Plus, Search, SquareDashed, X,
} from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { SurfaceMessage, SurfaceNotice, SurfaceState, SurfacePresentationUpdate } from '@features/workspace/public/surface-api';
import { externalDocuments, files, product } from '@platform/tauri/client';
import { Button } from '@shared/ui/button';
import { useI18n } from '@/lib/i18n';
import { toast } from '@/lib/toast';
import type { I18nKey } from '@/lib/i18n/locales';
import { describePdfError } from './pdf/pdf-errors';
import { highlightPdfTextLayer } from './pdf/pdf-highlight';
import { flattenPdfOutline, type PdfOutlineRow, type PdfOutlineTree } from './pdf/pdf-outline';
import { buildPdfPageText, findPdfTextMatches, normalizePdfText } from './pdf/pdf-text';
import { buildPdfQuote, hasQuotableText } from './pdf/pdf-quote';
import { PdfAnnotationLayer } from './pdf/pdf-annotation-layer';
import {
  annotationsOnPage,
  createAnnotation,
  normalizeAnnotation,
  removeAnnotation,
  upsertAnnotation,
  type PdfAnnotationData,
  type PdfAnnotationKind,
  type NormalizedRect,
} from './pdf/pdf-annotations';
import { decodePdfPayload, openPdfDocument, renderPdfTextLayer, type PdfDocumentHandle } from './pdf/pdf-engine';
import { clampPdfZoom, computeFitScale, fitPageScale, pdfAvailableWidth } from './pdf/pdf-fit';
import { extractAndIndexPdf } from './pdf/pdf-indexing';
import './pdf-preview.css';

const PAGE_GAP = 16;
const SIDEBAR_WIDTH = 232;
const THUMBNAIL_WIDTH = 132;
const MAX_SEARCH_HITS = 500;
const MAX_OUTLINE_DEPTH = 6;

type PdfStatus = 'loading' | 'ready' | 'failed';
type SidebarTab = 'outline' | 'thumbnails';

/** 传给每页批注层的接口，由顶层 PdfPreview 统一持有批注状态与持久化。 */
interface PdfAnnotationApi {
  tool: PdfAnnotationKind | null;
  color: string;
  selectedId: string | null;
  annotations: readonly PdfAnnotationData[];
  onSelect: (id: string | null) => void;
  onCreate: (page: number, kind: PdfAnnotationKind, rect: NormalizedRect, text?: string) => void;
  onDelete: (id: string) => void;
}

interface PdfSearchHit {
  /** 1 基页码。 */
  page: number;
  snippet: string;
}

function fileName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

function messageText(message: SurfaceMessage, t: ReturnType<typeof useI18n>['t']): string {
  const translated = t(message.key as I18nKey, message.params);
  return message.fallbackText ? `${translated}: ${message.fallbackText}` : translated;
}

function clampZoom(value: number): number {
  return clampPdfZoom(value);
}

/**
 * 高分屏按 2x 渲染，但放大到 600% 时单页 canvas 会到上亿像素。
 * 按 16M 像素上限回退倍率，保证不会因为内存分配失败而白屏。
 */
function canvasPixelRatio(width: number, height: number): number {
  const preferred = Math.min(window.devicePixelRatio || 1, 2);
  const pixels = width * height * preferred * preferred;
  const maxPixels = 16_000_000;
  if (pixels <= maxPixels) return preferred;
  return Math.max(0.5, preferred * Math.sqrt(maxPixels / pixels));
}

/** PDF.js 的目录目标既可能是命名目标，也可能直接是页引用数组。 */
async function outlinePageIndex(doc: PDFDocumentProxy, dest: unknown): Promise<number | null> {
  if (!dest) return null;
  try {
    const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || explicit.length === 0) return null;
    const ref = explicit[0];
    if (typeof ref === 'number') return ref;
    if (ref && typeof ref === 'object') return await doc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
    return null;
  } catch {
    return null;
  }
}

async function buildOutlineTree(doc: PDFDocumentProxy): Promise<PdfOutlineRow[]> {
  const raw = await doc.getOutline();
  if (!raw?.length) return [];
  const walk = async (
    nodes: readonly { title: string; dest: unknown; items?: readonly unknown[] }[],
    depth: number,
  ): Promise<PdfOutlineTree[]> => {
    const rows: PdfOutlineTree[] = [];
    for (const node of nodes) {
      const pageIndex = await outlinePageIndex(doc, node.dest);
      const children = depth < MAX_OUTLINE_DEPTH && node.items?.length
        ? await walk(node.items as readonly { title: string; dest: unknown; items?: readonly unknown[] }[], depth + 1)
        : [];
      rows.push({ title: node.title, pageIndex, children });
    }
    return rows;
  };
  return flattenPdfOutline(await walk(raw as readonly { title: string; dest: unknown; items?: readonly unknown[] }[], 0));
}

/** 单页渲染：canvas 画内容，文本层负责选择/复制与搜索高亮。 */
function PdfPageView({
  doc, pageNumber, scale, maxPageWidth, estimatedSize, query, activeHit, annotationApi,
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  /** 可用内容宽度；混排的宽页按此收窄，避免把滚动容器撑出横向滚动条。 */
  maxPageWidth: number;
  /** 页面真实尺寸到手之前的占位尺寸，避免虚拟列表先按 0 高排版再跳动。 */
  estimatedSize: { width: number; height: number };
  query: string;
  activeHit: number | null;
  annotationApi: PdfAnnotationApi | null;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const pristineTextRef = useRef<readonly Node[] | null>(null);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [textVersion, setTextVersion] = useState(0);
  const [failed, setFailed] = useState(false);
  const { t } = useI18n();

  useEffect(() => {
    let cancelled = false;
    let renderTask: { cancel: () => void } | null = null;
    let textLayer: { cancel: () => void } | null = null;
    let pageProxy: { cleanup: () => unknown } | null = null;
    setSize(null);
    setFailed(false);
    pristineTextRef.current = null;

    void (async () => {
      const page = await doc.getPage(pageNumber);
      pageProxy = page;
      if (cancelled) return;
      const effectiveScale = fitPageScale(scale, page.getViewport({ scale: 1 }).width, maxPageWidth);
      const viewport = page.getViewport({ scale: effectiveScale });
      const canvas = canvasRef.current;
      const textHost = textRef.current;
      if (!canvas || !textHost) return;

      const ratio = canvasPixelRatio(viewport.width, viewport.height);
      canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
      canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      setSize({ width: viewport.width, height: viewport.height });

      const context = canvas.getContext('2d');
      if (!context) return;
      const task = page.render({
        canvas,
        canvasContext: context,
        viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
      });
      renderTask = task;
      await task.promise;
      if (cancelled) return;

      textHost.replaceChildren();
      textHost.style.setProperty('--total-scale-factor', String(viewport.scale));
      textLayer = await renderPdfTextLayer(page, textHost, viewport);
      if (cancelled) return;
      pristineTextRef.current = Array.from(textHost.childNodes).map((node) => node.cloneNode(true));
      setTextVersion((version) => version + 1);
    })().catch((caught: unknown) => {
      if (cancelled) return;
      if (caught instanceof Error && caught.name === 'RenderingCancelledException') return;
      setFailed(true);
    });

    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
      // 离开视口的页释放渲染缓存；再次进入时按需重画。
      void pageProxy?.cleanup();
    };
  }, [doc, maxPageWidth, pageNumber, scale]);

  // 搜索高亮只重放文本层，不重画 canvas（翻命中时尤其明显）。
  useEffect(() => {
    const textHost = textRef.current;
    const pristine = pristineTextRef.current;
    if (!textHost || !pristine) return;
    textHost.replaceChildren(...pristine.map((node) => node.cloneNode(true)));
    if (query.trim()) highlightPdfTextLayer(textHost, query, activeHit);
  }, [activeHit, query, textVersion]);

  return (
    <div
      className="flowix-pdf-page"
      style={size ?? estimatedSize}
      data-pdf-page={pageNumber}
    >
      <canvas ref={canvasRef} className="flowix-pdf-canvas" />
      <div ref={textRef} className="flowix-pdf-text-layer" />
      {annotationApi && (
        <PdfAnnotationLayer
          page={pageNumber}
          annotations={annotationsOnPage(annotationApi.annotations, pageNumber)}
          tool={annotationApi.tool}
          color={annotationApi.color}
          selectedId={annotationApi.selectedId}
          onSelect={annotationApi.onSelect}
          onCreate={annotationApi.onCreate}
          onDelete={annotationApi.onDelete}
        />
      )}
      {failed && <p className="flowix-pdf-page-failed">{t('pdf.pageFailed')}</p>}
    </div>
  );
}

function PdfThumbnail({
  doc, pageNumber, active, rootRef, onSelect,
}: {
  doc: PDFDocumentProxy;
  pageNumber: number;
  active: boolean;
  rootRef: React.RefObject<HTMLElement | null>;
  onSelect: (page: number) => void;
}) {
  const hostRef = useRef<HTMLButtonElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const [height, setHeight] = useState(Math.round(THUMBNAIL_WIDTH * 1.294));

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setVisible(true);
    }, { root: rootRef.current ?? null, rootMargin: '240px' });
    observer.observe(host);
    return () => observer.disconnect();
  }, [rootRef]);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let task: { cancel: () => void } | null = null;
    void (async () => {
      const page = await doc.getPage(pageNumber);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const scale = THUMBNAIL_WIDTH / base.width;
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ratio = canvasPixelRatio(viewport.width, viewport.height);
      canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
      canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      setHeight(Math.round(viewport.height));
      const context = canvas.getContext('2d');
      if (!context) return;
      const renderTask = page.render({
        canvas, canvasContext: context, viewport,
        transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
      });
      task = renderTask;
      await renderTask.promise;
      // 缩略图只需要那一次位图，页级渲染缓存可以立刻释放。
      void page.cleanup();
    })().catch(() => undefined);
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, pageNumber, visible]);

  return (
    <button
      ref={hostRef}
      type="button"
      className={`flowix-pdf-thumb${active ? ' flowix-pdf-thumb--active' : ''}`}
      style={{ height }}
      onClick={() => onSelect(pageNumber)}
      aria-label={String(pageNumber)}
      aria-current={active ? 'page' : undefined}
    >
      {visible && <canvas ref={canvasRef} className="flowix-pdf-thumb-canvas" />}
      <span className="flowix-pdf-thumb-number">{pageNumber}</span>
    </button>
  );
}

export function PdfPreview({ filePath, scopePath, initialPage, reportPresentation }: {
  filePath: string;
  scopePath: string | null;
  /** One-shot page to reveal after the document opens (1-based). */
  initialPage?: number;
  reportPresentation?: (update: SurfacePresentationUpdate) => void;
}) {
  const { t } = useI18n();
  const [status, setStatus] = useState<PdfStatus>('loading');
  const [error, setError] = useState<SurfaceMessage | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [handle, setHandle] = useState<PdfDocumentHandle | null>(null);
  const [fitWidth, setFitWidth] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [containerWidth, setContainerWidth] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [sidebar, setSidebar] = useState<SidebarTab | null>(null);
  const [outlineRows, setOutlineRows] = useState<PdfOutlineRow[] | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<PdfSearchHit[]>([]);
  const [activeHit, setActiveHit] = useState(0);
  const [searching, setSearching] = useState(false);
  const [quote, setQuote] = useState<{ text: string; page: number; x: number; y: number } | null>(null);
  const [annotations, setAnnotations] = useState<PdfAnnotationData[]>([]);
  const [annotationTool, setAnnotationTool] = useState<PdfAnnotationKind | null>(null);
  const [annotationColor, setAnnotationColor] = useState('yellow');
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const annotationsRef = useRef<PdfAnnotationData[]>([]);
  const scrollRef = useRef<HTMLDivElement>(null);
  const sidebarRef = useRef<HTMLDivElement>(null);

  const doc = handle?.doc ?? null;
  const pageCount = handle?.pageCount ?? 0;
  const firstPageWidth = handle?.firstPageSize.width || 612;
  /** 可用内容宽度：页面渲染宽度的硬上限。 */
  const availableWidth = pdfAvailableWidth(containerWidth);

  // 「适合宽度」依赖容器实测宽度。首帧还没测出来之前不要按 1.0 去画，
  // 否则窄列里会先画一张比容器宽的页面，横向滚动条一闪而过（应用的原生滚动条常驻可见）。
  const fitScale = useMemo(
    () => computeFitScale(containerWidth, firstPageWidth),
    [containerWidth, firstPageWidth],
  );
  const layoutReady = fitWidth ? fitScale !== null : true;
  const scale = fitWidth ? (fitScale ?? 1) : zoom;

  const retry = useCallback(() => setRetryCount((count) => count + 1), []);

  // 读文件 → 解码 → 交给 PDF.js；卸载时释放 worker 和文档。
  useEffect(() => {
    let cancelled = false;
    let opened: PdfDocumentHandle | null = null;
    setStatus('loading');
    setError(null);
    setHandle(null);
    setOutlineRows(null);
    setCurrentPage(1);
    setPageInput('1');
    setHits([]);
    setQuery('');
    setAnnotations([]);
    annotationsRef.current = [];
    setSelectedAnnotationId(null);
    setAnnotationTool(null);

    void (async () => {
      try {
        const encoded = await files.readPdfFile(filePath, scopePath ?? undefined);
        if (cancelled) return;
        const bytes = decodePdfPayload(encoded);
        opened = await openPdfDocument(bytes);
        if (cancelled) {
          opened.destroy();
          return;
        }
        setHandle(opened);
        setStatus('ready');
      } catch (caught) {
        if (cancelled) return;
        const description = describePdfError(caught);
        setError({ key: description.key, fallbackText: description.fallbackText });
        setStatus('failed');
      }
    })();

    return () => {
      cancelled = true;
      opened?.destroy();
    };
  }, [filePath, retryCount, scopePath]);

  // 加载批注 sidecar（不存在时为空数组）。
  useEffect(() => {
    if (status !== 'ready') return;
    let cancelled = false;
    const load = async () => {
      try {
        const raw = await files.readPdfAnnotations(filePath, scopePath ?? undefined);
        if (cancelled) return;
        const normalized = raw
          .map(normalizeAnnotation)
          .filter((item): item is PdfAnnotationData => item !== null);
        annotationsRef.current = normalized;
        setAnnotations(normalized);
      } catch {
        // 批注是增强功能，读取失败不应影响 PDF 预览。
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [filePath, scopePath, status]);

  // 批注持久化：本地立即更新，随后异步写回 sidecar。
  const persistAnnotations = useCallback((next: PdfAnnotationData[]) => {
    annotationsRef.current = next;
    setAnnotations(next);
    void files.writePdfAnnotations(filePath, scopePath ?? undefined, next).catch(() => {
      toast.error(t('pdf.annotationSaveFailed'));
    });
  }, [filePath, scopePath, t]);

  const handleCreateAnnotation = useCallback((
    page: number, kind: PdfAnnotationKind, rect: NormalizedRect, text?: string,
  ) => {
    const annotation = createAnnotation(page, kind, rect, {
      text, color: annotationColor,
    });
    persistAnnotations(upsertAnnotation(annotationsRef.current, annotation));
    setSelectedAnnotationId(annotation.id);
  }, [annotationColor, persistAnnotations]);

  const handleDeleteAnnotation = useCallback((id: string) => {
    persistAnnotations(removeAnnotation(annotationsRef.current, id));
    setSelectedAnnotationId(null);
  }, [persistAnnotations]);

  const annotationApi: PdfAnnotationApi | null = status === 'ready' ? {
    tool: annotationTool,
    color: annotationColor,
    selectedId: selectedAnnotationId,
    annotations,
    onSelect: setSelectedAnnotationId,
    onCreate: handleCreateAnnotation,
    onDelete: handleDeleteAnnotation,
  } : null;

  useEffect(() => {
    if (!doc) return;
    let cancelled = false;
    void buildOutlineTree(doc).then((rows) => {
      if (!cancelled) setOutlineRows(rows);
    }).catch(() => {
      if (!cancelled) setOutlineRows([]);
    });
    return () => { cancelled = true; };
  }, [doc]);

  // 就绪后异步抽取全文写入跨 PDF 索引；失败静默，下次打开重建。
  useEffect(() => {
    if (!doc || status !== 'ready') return;
    void extractAndIndexPdf(doc, filePath, scopePath).catch(() => undefined);
  }, [doc, status, filePath, scopePath]);

  // 用 layout effect 在首帧绘制前完成测量：effect 阶段测量会先按未测量状态画一帧，
  // 那一帧的页面宽度（100%）足以让窄列冒出横向滚动条。
  // clientWidth 不含边框，且已扣除占布局的原生滚动条，正是页面可用的内容宽度。
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const measure = () => setContainerWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [status]);

  // 选中文本层内容时显示「复制引用」。只在阅读器滚动区内生效，避免与
  // 工具栏输入框等选区冲突；滚动/翻页时收起浮层。
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || status !== 'ready') return;
    const onSelectionChange = () => {
      const selection = window.getSelection();
      const text = selection?.toString() ?? '';
      if (!selection || selection.rangeCount === 0 || !hasQuotableText(text)) {
        setQuote(null);
        return;
      }
      const range = selection.getRangeAt(0);
      const anchorNode = range.startContainer;
      const anchorElement = anchorNode instanceof Element ? anchorNode : anchorNode.parentElement;
      const pageElement = anchorElement?.closest<HTMLElement>('[data-pdf-page]');
      if (!pageElement || !root.contains(pageElement)) {
        setQuote(null);
        return;
      }
      const rect = range.getBoundingClientRect();
      const rootRect = root.getBoundingClientRect();
      setQuote({
        text,
        page: Number.parseInt(pageElement.dataset.pdfPage ?? '1', 10) || 1,
        x: Math.min(Math.max(64, rect.left - rootRect.left + root.scrollLeft + rect.width / 2), root.scrollWidth - 64),
        y: Math.max(8, rect.top - rootRect.top + root.scrollTop - 8),
      });
    };
    const onScroll = () => setQuote(null);
    document.addEventListener('selectionchange', onSelectionChange);
    root.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      root.removeEventListener('scroll', onScroll);
    };
  }, [status]);

  const copyQuote = useCallback(async () => {
    if (!quote) return;
    const markdown = buildPdfQuote({ filePath, page: quote.page });
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(markdown);
      } else {
        const textarea = document.createElement('textarea');
        textarea.value = markdown;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      toast.success(t('pdf.quoteCopied'));
    } catch {
      toast.error(t('pdf.quoteNoSelection'));
    }
    window.getSelection()?.removeAllRanges();
    setQuote(null);
  }, [filePath, quote, t]);

  const virtualizer = useVirtualizer({
    count: pageCount,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => (handle ? handle.firstPageSize.height * scale + PAGE_GAP : 800),
    overscan: 2,
    getItemKey: (index) => index,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [scale, virtualizer]);

  const jumpToPage = useCallback((page: number) => {
    const target = Math.min(Math.max(1, Math.round(page)), Math.max(1, pageCount));
    setCurrentPage(target);
    setPageInput(String(target));
    virtualizer.scrollToIndex(target - 1, { align: 'start' });
  }, [pageCount, virtualizer]);

  // 页级链接 `file.pdf#page=N`：文档就绪后跳一次目标页。用 key 记录已消费的
  // 锚点，避免 virtualizer 尺寸变化或重渲染导致反复跳转。
  const revealedPageKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (status !== 'ready' || !doc || !initialPage || initialPage > pageCount) return;
    const key = `${filePath}:${initialPage}`;
    if (revealedPageKeyRef.current === key) return;
    revealedPageKeyRef.current = key;
    // 等虚拟列表完成一次布局后再滚动，确保目标页已挂载并可测量。
    const frame = window.requestAnimationFrame(() => jumpToPage(initialPage));
    return () => window.cancelAnimationFrame(frame);
  }, [doc, filePath, initialPage, jumpToPage, pageCount, status]);

  const onScroll = useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    const items = virtualizer.getVirtualItems();
    if (!items.length) return;
    const top = element.scrollTop + 8;
    const visible = items.find((item) => item.end > top) ?? items[items.length - 1];
    setCurrentPage((page) => (visible.index + 1 === page ? page : visible.index + 1));
  }, [virtualizer]);

  useEffect(() => { setPageInput(String(currentPage)); }, [currentPage]);

  // 文档内搜索：逐页取文本，最多收集 MAX_SEARCH_HITS 条。
  useEffect(() => {
    const needle = normalizePdfText(query);
    if (!doc || !searchOpen || needle.length < 1) {
      setHits([]);
      setSearching(false);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearching(true);
      void (async () => {
        const found: PdfSearchHit[] = [];
        for (let pageNumber = 1; pageNumber <= doc.numPages && found.length < MAX_SEARCH_HITS; pageNumber += 1) {
          if (cancelled) return;
          const page = await doc.getPage(pageNumber);
          const content = await page.getTextContent();
          const text = buildPdfPageText(content.items as { str: string; hasEOL?: boolean }[]);
          const matches = findPdfTextMatches(text, needle, MAX_SEARCH_HITS - found.length);
          for (const match of matches) found.push({ page: pageNumber, snippet: match.snippet });
        }
        if (cancelled) return;
        setSearching(false);
        setHits(found);
        setActiveHit(0);
        if (found.length) jumpToPage(found[0].page);
      })().catch(() => {
        if (!cancelled) setSearching(false);
      });
    }, 280);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [doc, jumpToPage, query, searchOpen]);

  const activeSearchHit = hits[activeHit] ?? null;
  const activeOrdinalOnPage = activeSearchHit
    ? hits.slice(0, activeHit + 1).filter((hit) => hit.page === activeSearchHit.page).length - 1
    : null;

  const moveHit = useCallback((step: number) => {
    if (!hits.length) return;
    const next = (activeHit + step + hits.length) % hits.length;
    setActiveHit(next);
    jumpToPage(hits[next].page);
  }, [activeHit, hits, jumpToPage]);

  const zoomBy = useCallback((factor: number) => {
    setFitWidth(false);
    setZoom((value) => clampZoom(Math.round((fitWidth ? scale : value) * factor * 100) / 100));
  }, [fitWidth, scale]);

  const revealContainingFolder = useCallback(async () => {
    try { await product.revealInFileManager(filePath); }
    catch { toast.error(t('memo.fileTree.openFailed')); }
  }, [filePath, t]);

  const openWithDefaultApp = useCallback(async () => {
    try { await externalDocuments.openWithDefaultApp(filePath, scopePath); }
    catch { toast.error(t('errors.friendly.externalOpen')); }
  }, [filePath, scopePath, t]);

  useEffect(() => {
    const reveal = { id: 'reveal', label: { key: 'document.file.openContainingFolder' }, enabled: true, run: revealContainingFolder };
    const openDefault = { id: 'open-default', label: { key: 'document.file.openWithDefaultApp' }, enabled: true, run: openWithDefaultApp };
    const notices: SurfaceNotice[] = [];
    if (status === 'failed' && error?.key === 'pdf.passwordProtected') {
      notices.push({ id: 'password', severity: 'warning', message: { key: 'pdf.passwordProtected' } });
    }
    const state: SurfaceState = status === 'loading'
      ? { status: 'loading', loadingMode: 'blocking', retainContent: false }
      : status === 'failed'
        ? { status: 'error', message: error ?? { key: 'pdf.previewFailed' },
            actions: [{ id: 'retry', label: { key: 'error.retry' }, enabled: true, run: retry }, reveal] }
        : { status: 'ready', notices };
    reportPresentation?.({ title: fileName(filePath), actions: [reveal, openDefault], state });
  }, [error, filePath, openWithDefaultApp, reportPresentation, retry, revealContainingFolder, status]);

  const zoomPercent = Math.round(scale * 100);

  return (
    <section
      className="flowix-pdf-preview relative flex h-full min-h-0 w-full min-w-0 flex-col overflow-hidden bg-[var(--background)]"
    >
      {!reportPresentation && status === 'loading' && (
        <div className="flex min-h-0 flex-1 items-center justify-center gap-2 text-sm text-[var(--muted-foreground)]" role="status">
          <LoaderCircle className="h-4 w-4 flowix-spin" aria-hidden="true" />
          {t('pdf.loading')}
        </div>
      )}
      {!reportPresentation && status === 'failed' && (
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <div className="max-w-lg text-center text-sm text-[var(--destructive)]" role="alert">
            <AlertCircle className="mx-auto mb-2 h-5 w-5" aria-hidden="true" />
            {error ? messageText(error, t) : t('pdf.previewFailed')}
          </div>
        </div>
      )}

      {status === 'ready' && doc && (
        <>
          <div className="flowix-pdf-toolbar">
            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm" className="flowix-pdf-icon-button"
                aria-label={t('pdf.outline')} tooltip={t('pdf.outline')} aria-pressed={sidebar === 'outline'}
                onClick={() => setSidebar((value) => (value === 'outline' ? null : 'outline'))}>
                <PanelLeft className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button type="button" variant="ghost" size="sm" className="flowix-pdf-icon-button"
                aria-label={t('pdf.thumbnails')} tooltip={t('pdf.thumbnails')} aria-pressed={sidebar === 'thumbnails'}
                onClick={() => setSidebar((value) => (value === 'thumbnails' ? null : 'thumbnails'))}>
                <LayoutGrid className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            <div className="flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm" className="flowix-pdf-icon-button"
                aria-label={t('pdf.zoomOut')} tooltip={t('pdf.zoomOut')} onClick={() => zoomBy(1 / 1.2)}>
                <Minus className="h-4 w-4" aria-hidden="true" />
              </Button>
              <button type="button" className="flowix-pdf-zoom-value" onClick={() => { setFitWidth(false); setZoom(1); }}
                title={t('pdf.resetZoom')}>{zoomPercent}%</button>
              <Button type="button" variant="ghost" size="sm" className="flowix-pdf-icon-button"
                aria-label={t('pdf.zoomIn')} tooltip={t('pdf.zoomIn')} onClick={() => zoomBy(1.2)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button type="button" variant="ghost" size="sm" className="flowix-pdf-icon-button"
                aria-label={t('pdf.fitWidth')} tooltip={t('pdf.fitWidth')} aria-pressed={fitWidth}
                onClick={() => setFitWidth((value) => !value)}>
                <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            <div className="flex items-center gap-1 text-xs text-[var(--muted-foreground)]">
              <input
                className="flowix-pdf-page-input"
                aria-label={t('pdf.pageNumber')}
                value={pageInput}
                inputMode="numeric"
                onChange={(event) => setPageInput(event.target.value.replace(/[^\d]/g, ''))}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return;
                  const value = Number.parseInt(pageInput, 10);
                  if (Number.isFinite(value)) jumpToPage(value);
                }}
                onBlur={() => setPageInput(String(currentPage))}
              />
              <span>/ {pageCount}</span>
            </div>

            <div className="ml-auto flex items-center gap-1">
              <Button type="button" variant="ghost" size="sm" className="flowix-pdf-icon-button"
                aria-label={t('pdf.annotationHighlight')} tooltip={t('pdf.annotationHighlight')}
                aria-pressed={annotationTool === 'highlight'}
                onClick={() => setAnnotationTool((value) => (value === 'highlight' ? null : 'highlight'))}>
                <Highlighter className="h-4 w-4" aria-hidden="true" />
              </Button>
              {/* 取色只对「正在用的批注工具」有意义，所以紧贴高亮按钮右侧、随工具出现：
                  三种批注共用同一个颜色，放到最右边会离它作用的按钮太远。 */}
              {annotationTool && (
                <button
                  type="button"
                  className="flowix-pdf-annotation-color"
                  style={{ backgroundColor: annotationColor }}
                  aria-label={t('pdf.annotationColor')}
                  title={t('pdf.annotationColor')}
                  onClick={() => {
                    const colors = ['yellow', 'green', 'blue', 'red'];
                    const index = colors.indexOf(annotationColor);
                    setAnnotationColor(colors[(index + 1) % colors.length]);
                  }}
                />
              )}
              <Button type="button" variant="ghost" size="sm" className="flowix-pdf-icon-button"
                aria-label={t('pdf.annotationRect')} tooltip={t('pdf.annotationRect')}
                aria-pressed={annotationTool === 'rect'}
                onClick={() => setAnnotationTool((value) => (value === 'rect' ? null : 'rect'))}>
                <SquareDashed className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button type="button" variant="ghost" size="sm" className="flowix-pdf-icon-button"
                aria-label={t('pdf.annotationNote')} tooltip={t('pdf.annotationNote')}
                aria-pressed={annotationTool === 'note'}
                onClick={() => setAnnotationTool((value) => (value === 'note' ? null : 'note'))}>
                <MessageSquarePlus className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button type="button" variant="ghost" size="sm" className="flowix-pdf-icon-button"
                aria-label={t('pdf.search')} tooltip={t('pdf.search')} aria-pressed={searchOpen}
                onClick={() => setSearchOpen((value) => !value)}>
                <Search className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            {/* 搜索条是工具栏的一个子项：宽度够就贴着搜索按钮向右展开，不够就自己
                折到工具栏第二行；底色和分隔线都跟着工具栏走，不再单独占一条横杠。 */}
            {searchOpen && (
              <div className="flowix-pdf-search">
                <input
                  autoFocus
                  className="flowix-pdf-search-input"
                  placeholder={t('pdf.searchPlaceholder')}
                  aria-label={t('pdf.searchPlaceholder')}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') { setSearchOpen(false); return; }
                    if (event.key === 'Enter') moveHit(event.shiftKey ? -1 : 1);
                  }}
                />
                <span className="flowix-pdf-search-count" aria-live="polite">
                  {searching
                    ? t('pdf.searching')
                    : query.trim().length < 1
                      ? ''
                      : hits.length === 0
                        ? t('pdf.searchNoResults')
                        : `${activeHit + 1} / ${hits.length}`}
                </span>
                <Button type="button" variant="ghost" size="sm" className="flowix-pdf-icon-button"
                  aria-label={t('pdf.searchPrevious')} tooltip={t('pdf.searchPrevious')}
                  disabled={hits.length === 0} onClick={() => moveHit(-1)}>
                  <ChevronUp className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button type="button" variant="ghost" size="sm" className="flowix-pdf-icon-button"
                  aria-label={t('pdf.searchNext')} tooltip={t('pdf.searchNext')}
                  disabled={hits.length === 0} onClick={() => moveHit(1)}>
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                </Button>
                <Button type="button" variant="ghost" size="sm" className="flowix-pdf-icon-button"
                  aria-label={t('pdf.closeSearch')} tooltip={t('pdf.closeSearch')}
                  onClick={() => setSearchOpen(false)}>
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              </div>
            )}
          </div>
          {/* 命中片段属于搜索面板：面板收起后不该在正文上方留一条孤立的摘要。
              高亮本身跟着 query 走，关面板不清查询，读者还能顺着高亮往下看。 */}
          {searchOpen && activeSearchHit && (
            <p className="flowix-pdf-search-snippet" title={activeSearchHit.snippet}>
              {activeSearchHit.snippet}
            </p>
          )}

          <div className="flex min-h-0 flex-1">
            {sidebar && (
              <aside className="flowix-pdf-sidebar" style={{ width: SIDEBAR_WIDTH }} ref={sidebarRef}>
                {sidebar === 'outline' ? (
                  outlineRows === null ? (
                    <p className="flowix-pdf-sidebar-empty">{t('pdf.loadingOutline')}</p>
                  ) : outlineRows.length === 0 ? (
                    <p className="flowix-pdf-sidebar-empty">{t('pdf.noOutline')}</p>
                  ) : (
                    <ul className="flowix-pdf-outline">
                      {outlineRows.map((row) => (
                        <li key={row.id}>
                          <button
                            type="button"
                            className="flowix-pdf-outline-row"
                            style={{ paddingLeft: 10 + row.depth * 12 }}
                            disabled={row.pageIndex === null}
                            aria-current={row.pageIndex !== null && row.pageIndex + 1 === currentPage ? 'true' : undefined}
                            onClick={() => { if (row.pageIndex !== null) jumpToPage(row.pageIndex + 1); }}
                          >
                            <span className="truncate">{row.title || t('pdf.untitledSection')}</span>
                            {row.pageIndex !== null && <span className="flowix-pdf-outline-page">{row.pageIndex + 1}</span>}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )
                ) : (
                  <div className="flowix-pdf-thumbs">
                    {Array.from({ length: pageCount }, (_, index) => (
                      <PdfThumbnail
                        key={index}
                        doc={doc}
                        pageNumber={index + 1}
                        active={index + 1 === currentPage}
                        rootRef={sidebarRef}
                        onSelect={jumpToPage}
                      />
                    ))}
                  </div>
                )}
              </aside>
            )}

            {/* 「适合宽度」下页面宽度已由 JS 钳到可用宽度，横向不该滚动。
                应用把 ::-webkit-scrollbar 改成了常驻可见的原生滚动条，亚像素级
                溢出就会多出一条常驻横杠，看起来像是整个窗体冒出滚动条 ——
                这里直接关掉横向滚动，需要横向拖动只剩手动放大这一条路径。 */}
            <div
              ref={scrollRef}
              className="flowix-pdf-scroll"
              style={{ overflowX: fitWidth ? 'hidden' : undefined }}
              onScroll={onScroll}
              tabIndex={0}
            >
              <div className="flowix-pdf-pages" style={{
                height: virtualizer.getTotalSize(),
                width: '100%',
                position: 'relative',
              }}>
                {layoutReady && virtualizer.getVirtualItems().map((item) => (
                  <div
                    key={item.key}
                    data-index={item.index}
                    ref={virtualizer.measureElement}
                    className="flowix-pdf-page-slot"
                    style={{ transform: `translateY(${item.start}px)` }}
                  >
                    <PdfPageView
                      doc={doc}
                      pageNumber={item.index + 1}
                      scale={scale}
                      maxPageWidth={fitWidth ? availableWidth : 0}
                      estimatedSize={{
                        width: fitWidth
                          ? Math.min(Math.round(firstPageWidth * scale), availableWidth)
                          : Math.round(firstPageWidth * scale),
                        height: Math.round((handle?.firstPageSize.height ?? 792) * scale),
                      }}
                      query={query}
                      activeHit={activeSearchHit && activeSearchHit.page === item.index + 1 ? activeOrdinalOnPage : null}
                      annotationApi={annotationApi}
                    />
                  </div>
                ))}
              </div>
              {quote && (
                <button
                  type="button"
                  className="flowix-pdf-quote-button"
                  style={{ left: quote.x, top: quote.y }}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => void copyQuote()}
                  aria-label={t('pdf.copyQuote')}
                  title={t('pdf.copyQuote')}
                >
                  {t('pdf.copyQuote')}
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
