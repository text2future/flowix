import { describe, expect, it } from 'vitest';
import {
  annotationsOnPage,
  createAnnotation,
  isRectSignificant,
  normalizeAnnotation,
  normalizeRect,
  rectFromDrag,
  removeAnnotation,
  upsertAnnotation,
} from './pdf-annotations';

const pageSize = { width: 400, height: 600 };

describe('PDF annotations', () => {
  it('normalizes pixel rectangles', () => {
    expect(normalizeRect({ x: 40, y: 60, width: 200, height: 120 }, pageSize)).toEqual({
      x: 0.1, y: 0.1, width: 0.5, height: 0.2,
    });
  });

  it('builds a rect from drag endpoints regardless of direction', () => {
    const rect = rectFromDrag({ x: 300, y: 400 }, { x: 100, y: 100 }, pageSize);
    expect(rect).toMatchObject({ x: 0.25, width: 0.5, height: 0.5 });
    expect(rect.y).toBeCloseTo(100 / 600, 6);
    expect(isRectSignificant(rect)).toBe(true);
    expect(isRectSignificant({ x: 0, y: 0, width: 0, height: 0 })).toBe(false);
  });

  it('creates annotations with defaults', () => {
    const annotation = createAnnotation(2, 'highlight', { x: 0.1, y: 0.1, width: 0.2, height: 0.05 });
    expect(annotation.page).toBe(2);
    expect(annotation.kind).toBe('highlight');
    expect(annotation.color).toBe('yellow');
    expect(annotation.id).toBeTruthy();
  });

  it('normalizes stored data defensively', () => {
    expect(normalizeAnnotation(null)).toBeNull();
    expect(normalizeAnnotation({ kind: 'bogus', page: 1 })).toBeNull();
    expect(normalizeAnnotation({ kind: 'note', page: 1, x: 2, y: -1, width: 0.5, height: 0.5 })).toMatchObject({
      page: 1, x: 1, y: 0, width: 0.5,
    });
  });

  it('upserts, removes and filters annotations', () => {
    const a = createAnnotation(1, 'rect', { x: 0, y: 0, width: 0.1, height: 0.1 });
    const b = createAnnotation(2, 'note', { x: 0, y: 0, width: 0.1, height: 0.1 });
    const withBoth = upsertAnnotation(upsertAnnotation([], a), b);
    expect(withBoth).toHaveLength(2);
    expect(annotationsOnPage(withBoth, 1)).toHaveLength(1);
    const updated = { ...a, text: 'changed' };
    expect(upsertAnnotation(withBoth, updated)).toHaveLength(2);
    expect(upsertAnnotation(withBoth, updated)[0].text).toBe('changed');
    expect(removeAnnotation(withBoth, a.id)).toHaveLength(1);
  });
});
