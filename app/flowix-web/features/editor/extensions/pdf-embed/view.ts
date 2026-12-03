import type { NodeViewRenderer } from '@tiptap/core';
import { files } from '@platform/tauri/client';
import { resolveDocumentRelativeHref } from '@/lib/document-relative-path';
import type { PdfDocumentHandle } from '@features/document/public/pdf-engine-api';
import type { EditorLinkContext } from '../../editor-link-resolution';
import type { EditorImageContext } from '../../editor-image-source';

export interface PdfEmbedViewOptions {
  getImageContext?: () => EditorImageContext | undefined;
  getLinkContext?: () => EditorLinkContext | undefined;
}

interface PdfEmbedAttrs {
  href: string;
  page: number;
  height: number;
}

function renderSkeleton(height: number): HTMLElement {
  const host = document.createElement('div');
  host.className = 'editor-pdf-embed';
  host.setAttribute('contenteditable', 'false');
  host.dataset.state = 'loading';
  host.style.setProperty('--pdf-embed-height', `${height}px`);

  const bar = document.createElement('div');
  bar.className = 'editor-pdf-embed__bar';
  bar.textContent = 'PDF';
  const status = document.createElement('span');
  status.className = 'editor-pdf-embed__status';
  status.setAttribute('role', 'status');
  status.textContent = '正在加载预览…';
  bar.append(status);

  const stage = document.createElement('div');
  stage.className = 'editor-pdf-embed__stage';
  const canvas = document.createElement('canvas');
  canvas.className = 'editor-pdf-embed__canvas';
  stage.append(canvas);

  host.append(bar, stage);
  return host;
}

/** 按容器宽度与目标高度渲染指定页，静态位图；点击交由链接上下文打开阅读器。 */
export function createPdfEmbedView(options: PdfEmbedViewOptions): NodeViewRenderer {
  return ({ node, editor }) => {
    let attrs = node.attrs as PdfEmbedAttrs;
    let destroyed = false;
    let generation = 0;
    let handle: PdfDocumentHandle | null = null;
    let renderTask: { cancel: () => void } | null = null;
    let observer: IntersectionObserver | null = null;
    let visible = false;
    const dom = renderSkeleton(attrs.height);
    const stage = dom.querySelector<HTMLElement>('.editor-pdf-embed__stage')!;
    const status = dom.querySelector<HTMLElement>('.editor-pdf-embed__status')!;
    const canvas = dom.querySelector<HTMLCanvasElement>('.editor-pdf-embed__canvas')!;

    const label = () => `${attrs.href.split(/[\\/]/).pop() || attrs.href} · 第 ${attrs.page} 页`;

    const draw = async () => {
      if (!visible || destroyed || editor.isDestroyed) return;
      const version = ++generation;
      handle?.destroy();
      handle = null;
      renderTask?.cancel();
      renderTask = null;
      dom.dataset.state = 'loading';
      status.textContent = '正在加载预览…';

      const imageContext = options.getImageContext?.();
      const target = resolveDocumentRelativeHref(attrs.href, imageContext?.documentPath);
      if (!target || target.isDirectory) {
        dom.dataset.state = 'error';
        status.textContent = '找不到 PDF 文件';
        return;
      }
      try {
        const encoded = await files.readPdfFile(target.path, imageContext?.scopePath ?? undefined);
        if (destroyed || version !== generation || editor.isDestroyed) return;
        // pdf.js 是整条编辑器首开路径里最重的一块（引擎 + worker + cmap 约 1.3MB）。
        // 内嵌预览只在文档里真的出现 pdfEmbed 节点时才需要它，所以按需加载：
        // 静态引用会把这份下载量摊到每个打开笔记的用户身上。
        const { decodePdfPayload, openPdfDocument } = await import('@features/document/public/pdf-engine-api');
        handle = await openPdfDocument(decodePdfPayload(encoded));
        if (destroyed || version !== generation || editor.isDestroyed) {
          handle.destroy();
          handle = null;
          return;
        }
        const page = await handle.doc.getPage(Math.min(attrs.page, handle.pageCount));
        const base = page.getViewport({ scale: 1 });
        const width = Math.max(1, stage.clientWidth || 480);
        const scale = width / base.width;
        const viewport = page.getViewport({ scale });
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
        canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
        canvas.style.width = `${viewport.width}px`;
        canvas.style.height = `${viewport.height}px`;
        const context = canvas.getContext('2d');
        if (!context) throw new Error('PDF_EMBED_NO_CANVAS');
        const task = page.render({
          canvas, canvasContext: context, viewport,
          transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0],
        });
        renderTask = task;
        await task.promise;
        if (destroyed || version !== generation) return;
        void page.cleanup();
        dom.dataset.state = 'ready';
        status.textContent = label();
      } catch {
        if (destroyed || version !== generation) return;
        dom.dataset.state = 'error';
        status.textContent = '无法预览此 PDF';
      }
    };

    observer = new IntersectionObserver((entries) => {
      if (entries.some(entry => entry.isIntersecting) && !visible) {
        visible = true;
        void draw();
      }
    }, { rootMargin: '400px' });
    observer.observe(dom);

    dom.addEventListener('click', (event) => {
      event.preventDefault();
      const link = options.getLinkContext?.();
      const imageContext = options.getImageContext?.();
      const target = resolveDocumentRelativeHref(attrs.href, imageContext?.documentPath);
      if (!link?.openLocalPath || !target) return;
      // 复用页级链接链路：anchor=page=N 由 PdfPreview 消费后跳到目标页。
      void link.openLocalPath({ ...target, anchor: `page=${attrs.page}` });
    });

    return {
      dom,
      ignoreMutation: () => true,
      stopEvent: event => event.target instanceof Element && !!event.target.closest('canvas, a, button'),
      update(next) {
        const nextAttrs = next.attrs as PdfEmbedAttrs;
        const changed = nextAttrs.href !== attrs.href
          || nextAttrs.page !== attrs.page
          || nextAttrs.height !== attrs.height;
        if (!changed) return true;
        attrs = nextAttrs;
        dom.style.setProperty('--pdf-embed-height', `${attrs.height}px`);
        if (visible) void draw();
        return true;
      },
      destroy() {
        destroyed = true;
        generation += 1;
        observer?.disconnect();
        renderTask?.cancel();
        handle?.destroy();
      },
    };
  };
}
