'use client';

import type { PDFDocumentProxy } from 'pdfjs-dist';
import { indexPdfPages, isPdfIndexFresh, type PdfPageTextPayload } from '@platform/tauri/client';
import { getDocumentResourceSnapshot } from '@features/document/public/resource-context';

/** 大 PDF 只索引前 N 页，避免长时间占用主线程与索引膨胀。 */
const MAX_INDEXED_PAGES = 500;

/** 由 scopePath（即 notebook.path）解析所属笔记本。 */
export function resolveNotebookForScope(scopePath: string | null): { id: string; path: string } | null {
  if (!scopePath) return null;
  const notebooks = getDocumentResourceSnapshot().notebooks;
  const found = notebooks.find((notebook) => notebook.path === scopePath);
  return found ? { id: found.id, path: found.path } : null;
}

/** 把每页抽取出的文本串转成索引 payload；空白页跳过。 */
export function buildPdfPagePayloads(pageTexts: string[]): PdfPageTextPayload[] {
  const payloads: PdfPageTextPayload[] = [];
  pageTexts.forEach((text, index) => {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (normalized) payloads.push({ page: index + 1, text: normalized });
  });
  return payloads;
}

/**
 * 同一文件正在抽取时就复用那次任务：分栏里同一个 PDF 可以同时开在两个列，
 * 没去重等于把 500 页抽两遍。
 */
const indexingInFlight = new Map<string, Promise<boolean>>();

async function indexPdfDocument(
  doc: PDFDocumentProxy,
  filePath: string,
  notebook: { id: string; path: string },
): Promise<boolean> {
  if (await isPdfIndexFresh(notebook.id, notebook.path, filePath)) return false;
  const pageCount = Math.min(doc.numPages, MAX_INDEXED_PAGES);
  const pageTexts: string[] = [];
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    const page = await doc.getPage(pageNumber);
    const content = await page.getTextContent();
    pageTexts.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '));
  }
  const payloads = buildPdfPagePayloads(pageTexts);
  // 空结果也要写：扫描件没有文字层，但旧行必须清掉、指纹要落下，
  // 否则每次打开都会把同样 500 页重新抽一遍。
  await indexPdfPages(notebook.id, notebook.path, filePath, payloads);
  return payloads.length > 0;
}

/**
 * 文档就绪后按需抽取全文并覆盖写入索引。
 *
 * 抽取一页文本就要跑一次 `getTextContent`，500 页的 PDF 是打开文档时最贵的一步，
 * 而索引本身只是可丢弃的派生态 —— 所以先问后端「磁盘上这个文件是不是已经按当前
 * 版本建过索引」（mtime + 字节数指纹），命中就整段跳过。
 *
 * 失败只记录日志，不影响阅读器本身 —— 索引是纯派生态，下次打开会重建。
 */
export function extractAndIndexPdf(
  doc: PDFDocumentProxy,
  filePath: string,
  scopePath: string | null,
): Promise<boolean> {
  const notebook = resolveNotebookForScope(scopePath);
  if (!notebook) return Promise.resolve(false);
  const key = `${notebook.id}\u0000${filePath}`;
  const running = indexingInFlight.get(key);
  if (running) return running;
  const task = indexPdfDocument(doc, filePath, notebook)
    .catch(() => false)
    .finally(() => { indexingInFlight.delete(key); });
  indexingInFlight.set(key, task);
  return task;
}
