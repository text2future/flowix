/**
 * PDF 批注的坐标与 CRUD 工具。坐标归一化到 0..1（相对页面尺寸），
 * 这样批注不依赖具体缩放比例。存储口径与 Rust 的 PdfAnnotation 一致。
 */

export type PdfAnnotationKind = 'highlight' | 'note' | 'rect';

export interface PdfAnnotationData {
  id: string;
  page: number;
  kind: PdfAnnotationKind;
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  color: string;
  createdAt: number;
}

export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 把像素矩形转成 0..1 归一化坐标。 */
export function normalizeRect(
  rect: NormalizedRect,
  pageSize: { width: number; height: number },
): NormalizedRect {
  const width = Math.max(1, pageSize.width);
  const height = Math.max(1, pageSize.height);
  return {
    x: clamp(rect.x / width, 0, 1),
    y: clamp(rect.y / height, 0, 1),
    width: clamp(rect.width / width, 0, 1 - clamp(rect.x / width, 0, 1)),
    height: clamp(rect.height / height, 0, 1 - clamp(rect.y / height, 0, 1)),
  };
}

/** 从两个拖拽端点构造规范矩形（左上角 + 正宽高），再归一化。 */
export function rectFromDrag(
  start: { x: number; y: number },
  end: { x: number; y: number },
  pageSize: { width: number; height: number },
): NormalizedRect {
  return normalizeRect({
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  }, pageSize);
}

/** 判断归一化矩形是否足够大，避免误触产生空批注。 */
export function isRectSignificant(rect: NormalizedRect): boolean {
  return rect.width > 0 && rect.height > 0;
}

export function createAnnotation(
  page: number,
  kind: PdfAnnotationKind,
  rect: NormalizedRect,
  options: { text?: string; color?: string; now?: number } = {},
): PdfAnnotationData {
  return {
    id: createAnnotationId(),
    page,
    kind,
    x: rect.x,
    y: rect.y,
    width: rect.width,
    height: rect.height,
    text: options.text ?? '',
    color: options.color ?? 'yellow',
    createdAt: options.now ?? Date.now(),
  };
}

function createAnnotationId(): string {
  const cryptoRef = globalThis.crypto;
  if (cryptoRef?.randomUUID) return cryptoRef.randomUUID();
  return `a-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/** 归一化存储数据（防御损坏/旧格式的 sidecar）。 */
export function normalizeAnnotation(value: unknown): PdfAnnotationData | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  const kind = raw.kind;
  if (kind !== 'highlight' && kind !== 'note' && kind !== 'rect') return null;
  const page = Number(raw.page);
  if (!Number.isInteger(page) || page < 1) return null;
  const number = (key: string) => {
    const parsed = Number(raw[key]);
    return Number.isFinite(parsed) ? parsed : 0;
  };
  return {
    id: typeof raw.id === 'string' ? raw.id : createAnnotationId(),
    page,
    kind,
    x: clamp(number('x'), 0, 1),
    y: clamp(number('y'), 0, 1),
    width: clamp(number('width'), 0, 1),
    height: clamp(number('height'), 0, 1),
    text: typeof raw.text === 'string' ? raw.text : '',
    color: typeof raw.color === 'string' ? raw.color : 'yellow',
    createdAt: number('createdAt') || Date.now(),
  };
}

export function upsertAnnotation(
  annotations: readonly PdfAnnotationData[],
  annotation: PdfAnnotationData,
): PdfAnnotationData[] {
  const index = annotations.findIndex(item => item.id === annotation.id);
  if (index < 0) return [...annotations, annotation];
  const next = [...annotations];
  next[index] = annotation;
  return next;
}

export function removeAnnotation(
  annotations: readonly PdfAnnotationData[],
  id: string,
): PdfAnnotationData[] {
  return annotations.filter(item => item.id !== id);
}

export function annotationsOnPage(
  annotations: readonly PdfAnnotationData[],
  page: number,
): PdfAnnotationData[] {
  return annotations.filter(item => item.page === page);
}
