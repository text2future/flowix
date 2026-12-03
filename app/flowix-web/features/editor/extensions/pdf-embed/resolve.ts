/**
 * `![[file.pdf#page=3&height=400]]` 嵌入语法的解析与序列化。
 *
 * 只处理以 .pdf 结尾的目标；其他 wiki 目标（笔记、图片）仍由 noteReference
 * 处理。page 从 1 起，height 是预览像素高度。
 */

import { decodeDocumentHref } from '@/lib/document-relative-path';

export interface PdfEmbedTarget {
  /** 原始路径（解码后），交给 resolveDocumentRelativeHref 定位文件。 */
  href: string;
  page: number;
  height: number;
}

const DEFAULT_PAGE = 1;
const DEFAULT_HEIGHT = 320;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 1200;
const MAX_PAGE = 100_000;

/** 解析 wiki 目标里的 `#page=N&height=H` 片段。 */
export function parsePdfEmbedParams(fragment: string | null | undefined): { page: number; height: number } {
  const raw = (fragment ?? '').replace(/^#+/, '');
  const params = new URLSearchParams(raw);
  const pageValue = Number.parseInt(params.get('page') ?? '', 10);
  const heightValue = Number.parseInt(params.get('height') ?? '', 10);
  const page = Number.isFinite(pageValue) && pageValue >= 1 && pageValue <= MAX_PAGE ? pageValue : DEFAULT_PAGE;
  const height = Number.isFinite(heightValue) && heightValue > 0
    ? Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, heightValue)) : DEFAULT_HEIGHT;
  return { page, height };
}

/** 解析 `[[...]]` 内的原文；非 PDF 目标返回 null。 */
export function parsePdfEmbedTarget(raw: string): PdfEmbedTarget | null {
  const hash = raw.indexOf('#');
  const href = decodeDocumentHref((hash < 0 ? raw : raw.slice(0, hash)).trim());
  if (!/\.pdf$/i.test(href)) return null;
  const { page, height } = parsePdfEmbedParams(hash < 0 ? '' : raw.slice(hash));
  return { href, page, height };
}

/** 在任意源码串起始处匹配 `![[...pdf...]]`，返回 token 原文。 */
export function matchPdfEmbedAtStart(src: string): { raw: string; target: string } | null {
  if (!src.startsWith('![[')) return null;
  const end = src.indexOf(']]', 3);
  if (end < 0 || /[\r\n]/.test(src.slice(3, end))) return null;
  const target = src.slice(3, end);
  if (!parsePdfEmbedTarget(target)) return null;
  const raw = src.slice(0, end + 2);
  return { raw, target };
}

/** 扫描整段源码，找出所有 PDF 嵌入 token 的起止位置（排除代码块由调用方保证）。 */
export function pdfEmbedSpans(source: string) {
  const spans: Array<{ start: number; end: number; target: PdfEmbedTarget }> = [];
  for (let at = 0; at < source.length; at += 1) {
    if (source[at] !== '!' || source[at + 1] !== '[' || source[at + 2] !== '[') continue;
    const match = matchPdfEmbedAtStart(source.slice(at));
    if (!match) continue;
    spans.push({ start: at, end: at + match.raw.length, target: parsePdfEmbedTarget(match.target)! });
    at += match.raw.length - 1;
  }
  return spans;
}

/** 序列化为规范语法。 */
export function serializePdfEmbed(href: string, page: number, height: number): string {
  const normalizedPage = Number.isFinite(page) && page >= 1 ? Math.round(page) : DEFAULT_PAGE;
  const normalizedHeight = Number.isFinite(height) && height > 0
    ? Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(height))) : DEFAULT_HEIGHT;
  return `![[${href}#page=${normalizedPage}&height=${normalizedHeight}]]`;
}
