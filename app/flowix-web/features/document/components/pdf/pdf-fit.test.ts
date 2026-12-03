import { describe, expect, it } from 'vitest';
import { computeFitScale, fitPageScale, pdfAvailableWidth, PDF_PAGE_PADDING } from './pdf-fit';

describe('computeFitScale', () => {
  it('leaves the page gutter on both sides', () => {
    // 864 的容器、612 的 A4 页面：可用 800，缩放比必须让页面严格落在 800 内。
    const scale = computeFitScale(864, 612);
    expect(scale).not.toBeNull();
    expect(612 * (scale as number)).toBeLessThanOrEqual(864 - PDF_PAGE_PADDING * 2);
  });

  it('never rounds a page past the available width', () => {
    // 0.119 这类无限小数会被四舍五入顶出去，必须向下取整。
    for (const containerWidth of [601, 612, 777, 913, 1024]) {
      const scale = computeFitScale(containerWidth, 471.6) as number;
      const gutter = containerWidth - PDF_PAGE_PADDING * 2;
      expect(471.6 * scale).toBeLessThanOrEqual(gutter + 1e-9);
    }
  });

  it('reports "not measured yet" instead of falling back to 100%', () => {
    expect(computeFitScale(0, 612)).toBeNull();
    // 容器比留白还窄时退回最小比例，而不是让调用方一直等一个"未测量"状态。
    expect(computeFitScale(40, 612)).toBe(0.25);
  });

  it('clamps to the zoom range for very wide or very narrow panes', () => {
    expect(computeFitScale(100_000, 10)).toBe(6);
    expect(computeFitScale(300, 4000)).toBe(0.25);
  });
});

describe('fitPageScale', () => {
  it('keeps the base scale when the page already fits', () => {
    expect(fitPageScale(1.19, 471.6, 600)).toBe(1.19);
  });

  it('shrinks a wider mixed-layout page instead of overflowing the pane', () => {
    const scale = fitPageScale(1.19, 792, 560);
    expect(792 * scale).toBeCloseTo(560, 5);
  });

  it('is a no-op before the pane is measured', () => {
    expect(fitPageScale(1, 612, 0)).toBe(1);
  });
});

describe('pdfAvailableWidth', () => {
  it('never returns a negative width', () => {
    expect(pdfAvailableWidth(0)).toBe(0);
    expect(pdfAvailableWidth(200)).toBe(200 - PDF_PAGE_PADDING * 2);
  });
});
