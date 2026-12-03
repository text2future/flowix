/**
 * 在 PDF 文本层里标出搜索命中。
 *
 * 文本层是 pdf.js 生成的绝对定位 span，每个 span 是一段连续文本；命中跨 span
 * 时不在这里拆行（只标能完整命中的 span），保证不破坏排版。`activeOrdinal`
 * 传的是「本页第几个命中」，用于高亮当前结果。
 */

export const PDF_HIT_CLASS = 'flowix-pdf-hit';
export const PDF_HIT_ACTIVE_CLASS = 'flowix-pdf-hit--active';

/** 返回本次高亮的命中数量（也用于与搜索结果计数对齐）。 */
export function highlightPdfTextLayer(
  container: HTMLElement,
  query: string,
  activeOrdinal: number | null = null,
): number {
  const needle = query.trim().toLowerCase();
  if (!needle) return 0;
  let ordinal = 0;
  const spans = Array.from(container.querySelectorAll('span')).filter((span) => (
    span.childElementCount === 0
    && span.getAttribute('role') !== 'img'
    && (span.textContent?.length ?? 0) > 0
  ));

  for (const span of spans) {
    const text = span.textContent ?? '';
    const haystack = text.toLowerCase();
    let index = haystack.indexOf(needle);
    if (index === -1) continue;

    const fragment = document.createDocumentFragment();
    let cursor = 0;
    while (index !== -1) {
      if (index > cursor) fragment.appendChild(document.createTextNode(text.slice(cursor, index)));
      const mark = document.createElement('mark');
      mark.className = ordinal === activeOrdinal ? `${PDF_HIT_CLASS} ${PDF_HIT_ACTIVE_CLASS}` : PDF_HIT_CLASS;
      mark.textContent = text.slice(index, index + needle.length);
      fragment.appendChild(mark);
      cursor = index + needle.length;
      ordinal += 1;
      index = haystack.indexOf(needle, cursor);
    }
    if (cursor < text.length) fragment.appendChild(document.createTextNode(text.slice(cursor)));
    span.replaceChildren(fragment);
  }
  return ordinal;
}
