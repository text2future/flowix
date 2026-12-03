/**
 * PDF.js 运行时的对外入口。
 *
 * 编辑器里的 `pdf-embed` NodeView 也要自己开文档（内嵌页要按需渲染），但它属于
 * `features/editor`，只能经由 public 入口依赖本 feature。这里是唯一的合法出口：
 * 不要从 `@features/document/components/pdf/pdf-engine` 直接引用。
 */
export {
  decodePdfPayload,
  openPdfDocument,
  type PdfDocumentHandle,
} from '../components/pdf/pdf-engine';
