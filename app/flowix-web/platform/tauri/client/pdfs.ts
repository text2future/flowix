'use client';

import { invoke } from '@tauri-apps/api/core';

/** 跨 PDF 全文搜索命中（页码 1 基）。 */
export interface PdfSearchHit {
  notebookId: string;
  relativePath: string;
  page: number;
  snippet: string;
}

/** 一页的可索引文本。 */
export interface PdfPageTextPayload {
  page: number;
  text: string;
}

/** 覆盖写入某个 PDF 的全文索引（文本由前端 PDF.js 抽取）。 */
export function indexPdfPages(notebookId: string, notebookPath: string, filePath: string, pages: PdfPageTextPayload[]): Promise<number> {
  return invoke<number>('index_pdf_pages', { notebookId, notebookPath, filePath, pages });
}

/**
 * 磁盘上的 PDF 是否已经按当前版本建过索引。
 *
 * 指纹（mtime + 字节数）由 Rust 侧在同一时刻读取并随索引一起落库；
 * 返回 true 时前端可以整段跳过全文抽取。
 */
export function isPdfIndexFresh(notebookId: string, notebookPath: string, filePath: string): Promise<boolean> {
  return invoke<boolean>('pdf_index_is_fresh', { notebookId, notebookPath, filePath });
}

/** 删除某个 PDF 的全文索引。 */
export function removePdfIndex(notebookId: string, notebookPath: string, filePath: string): Promise<void> {
  return invoke<void>('remove_pdf_index', { notebookId, notebookPath, filePath });
}

/** 跨 PDF 搜索，命中按页返回。 */
export function searchPdfs(notebookId: string, query: string, limit?: number): Promise<PdfSearchHit[]> {
  return invoke<PdfSearchHit[]>('search_pdfs', { notebookId, query, limit });
}
