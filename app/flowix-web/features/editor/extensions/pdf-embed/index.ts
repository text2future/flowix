export { PdfEmbed } from './node';
export { PdfEmbedMarkdownExtension, pdfEmbedMarkdownSpec } from './markdown';
export {
  matchPdfEmbedAtStart,
  parsePdfEmbedParams,
  parsePdfEmbedTarget,
  pdfEmbedSpans,
  serializePdfEmbed,
  type PdfEmbedTarget,
} from './resolve';
