import { describe, expect, it } from 'vitest';
import { highlightPdfTextLayer, PDF_HIT_ACTIVE_CLASS, PDF_HIT_CLASS } from './pdf-highlight';

function textLayer(contents: string[]): HTMLElement {
  const container = document.createElement('div');
  for (const content of contents) {
    const span = document.createElement('span');
    span.textContent = content;
    container.appendChild(span);
  }
  return container;
}

describe('highlightPdfTextLayer', () => {
  it('wraps every hit inside a single text run', () => {
    const layer = textLayer(['alpha beta alpha']);
    expect(highlightPdfTextLayer(layer, 'alpha')).toBe(2);
    expect(layer.querySelectorAll(`mark.${PDF_HIT_CLASS}`)).toHaveLength(2);
    expect(layer.textContent).toBe('alpha beta alpha');
  });

  it('marks the active ordinal across spans', () => {
    const layer = textLayer(['foo', 'foo foo']);
    highlightPdfTextLayer(layer, 'foo', 1);
    const marks = [...layer.querySelectorAll('mark')];
    expect(marks.map((mark) => mark.classList.contains(PDF_HIT_ACTIVE_CLASS)))
      .toEqual([false, true, false]);
  });

  it('matches case-insensitively and keeps the original casing', () => {
    const layer = textLayer(['Total TOTAL']);
    highlightPdfTextLayer(layer, 'total', null);
    expect([...layer.querySelectorAll('mark')].map((mark) => mark.textContent))
      .toEqual(['Total', 'TOTAL']);
  });

  it('leaves the layer untouched when the query is blank', () => {
    const layer = textLayer(['unchanged']);
    expect(highlightPdfTextLayer(layer, '  ')).toBe(0);
    expect(layer.querySelectorAll('mark')).toHaveLength(0);
  });

  it('skips image placeholders in the text layer', () => {
    const layer = textLayer(['caption']);
    const image = document.createElement('span');
    image.setAttribute('role', 'img');
    image.textContent = 'caption';
    layer.appendChild(image);
    expect(highlightPdfTextLayer(layer, 'caption')).toBe(1);
  });
});
