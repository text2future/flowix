import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PDFDocumentProxy } from 'pdfjs-dist';

const isPdfIndexFresh = vi.fn<(notebookId: string, notebookPath: string, filePath: string) => Promise<boolean>>();
const indexPdfPages = vi.fn<(notebookId: string, notebookPath: string, filePath: string, pages: unknown[]) => Promise<number>>();

vi.mock('@platform/tauri/client', () => ({
  isPdfIndexFresh: (...args: [string, string, string]) => isPdfIndexFresh(...args),
  indexPdfPages: (...args: [string, string, string, unknown[]]) => indexPdfPages(...args),
}));

vi.mock('@features/document/public/resource-context', () => ({
  getDocumentResourceSnapshot: () => ({ notebooks: [{ id: 'nb', path: '/nb' }] }),
}));

const { extractAndIndexPdf } = await import('./pdf-indexing');

function fakeDoc(pageTexts: string[]): { doc: PDFDocumentProxy; getPage: ReturnType<typeof vi.fn> } {
  const getPage = vi.fn(async (pageNumber: number) => ({
    getTextContent: async () => ({ items: [{ str: pageTexts[pageNumber - 1] ?? '' }] }),
  }));
  return { doc: { numPages: pageTexts.length, getPage } as unknown as PDFDocumentProxy, getPage };
}

describe('extractAndIndexPdf', () => {
  beforeEach(() => {
    isPdfIndexFresh.mockReset();
    indexPdfPages.mockReset();
    indexPdfPages.mockResolvedValue(0);
  });

  it('already-fresh documents skip extraction entirely', async () => {
    isPdfIndexFresh.mockResolvedValue(true);
    const { doc, getPage } = fakeDoc(['一', '二']);

    await expect(extractAndIndexPdf(doc, '/nb/a.pdf', '/nb')).resolves.toBe(false);
    expect(getPage).not.toHaveBeenCalled();
    expect(indexPdfPages).not.toHaveBeenCalled();
  });

  it('writes pages when the fingerprint changed', async () => {
    isPdfIndexFresh.mockResolvedValue(false);
    const { doc } = fakeDoc(['hello', 'world']);

    await expect(extractAndIndexPdf(doc, '/nb/a.pdf', '/nb')).resolves.toBe(true);
    expect(indexPdfPages).toHaveBeenCalledWith('nb', '/nb', '/nb/a.pdf', [
      { page: 1, text: 'hello' },
      { page: 2, text: 'world' },
    ]);
  });

  it('still writes an empty index for scanned PDFs so they are not re-extracted every time', async () => {
    isPdfIndexFresh.mockResolvedValue(false);
    const { doc } = fakeDoc(['', '   ']);

    await expect(extractAndIndexPdf(doc, '/nb/scan.pdf', '/nb')).resolves.toBe(false);
    expect(indexPdfPages).toHaveBeenCalledWith('nb', '/nb', '/nb/scan.pdf', []);
  });

  it('dedupes the same file opened in two columns', async () => {
    isPdfIndexFresh.mockResolvedValue(false);
    const { doc, getPage } = fakeDoc(['a', 'b']);

    const first = extractAndIndexPdf(doc, '/nb/a.pdf', '/nb');
    const second = extractAndIndexPdf(doc, '/nb/a.pdf', '/nb');
    await Promise.all([first, second]);

    expect(getPage).toHaveBeenCalledTimes(2);
    expect(indexPdfPages).toHaveBeenCalledTimes(1);
  });

  it('a file outside any notebook is left alone', async () => {
    const { doc, getPage } = fakeDoc(['a']);

    await expect(extractAndIndexPdf(doc, '/other/a.pdf', '/other')).resolves.toBe(false);
    expect(getPage).not.toHaveBeenCalled();
  });
});
