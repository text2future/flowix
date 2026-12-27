import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useGlobalSearchResults } from './use-global-search-results';

const search = vi.hoisted(() => ({ notes: vi.fn(), pdf: vi.fn() }));
vi.mock('@platform/tauri/client', () => ({ notes: { search: search.notes }, searchPdfs: search.pdf }));

let root: Root;
let results: ReturnType<typeof useGlobalSearchResults>;
function Probe({ id, query }: { id: string; query: string }) {
  results = useGlobalSearchResults(id, query);
  return null;
}
async function render(query: string, id = 'a') {
  await act(async () => root.render(<Probe id={id} query={query} />));
  await act(async () => vi.advanceTimersByTimeAsync(150));
}
beforeEach(() => {
  vi.useFakeTimers();
  root = createRoot(document.createElement('div'));
  search.notes.mockResolvedValue([]);
  search.pdf.mockResolvedValue([]);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.resetAllMocks();
});

it('shows notes while PDFs are still pending and ignores a late response after clearing', async () => {
  let finish!: (items: unknown[]) => void;
  search.notes.mockResolvedValue([{ title: '笔记' }]);
  search.pdf.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  await render('方案');
  expect(results.hits[0].title).toBe('笔记');
  expect(results.pending).toBe(true);
  await render('');
  await act(async () => finish([{ page: 1 }]));
  expect(results).toEqual({ hits: [], pdfHits: [], pending: false });
});

it('keeps PDF results when notes finish late for a previous notebook', async () => {
  let finish!: (items: unknown[]) => void;
  search.notes.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
  search.pdf.mockResolvedValue([{ page: 2 }]);
  await render('方案');
  expect(results.pdfHits[0].page).toBe(2);
  await render('方案', 'b');
  await act(async () => finish([{ title: '过期' }]));
  expect(results.hits).toEqual([]);
  expect(results.pending).toBe(false);
});

it('settles empty results after a PDF failure and skips empty terms', async () => {
  await render('   ');
  expect(search.notes).not.toHaveBeenCalled();
  expect(search.pdf).not.toHaveBeenCalled();
  search.pdf.mockRejectedValueOnce(new Error('unavailable'));
  await render('  方案  ');
  expect(search.notes).toHaveBeenCalledWith('a', '方案', 30);
  expect(results).toEqual({ hits: [], pdfHits: [], pending: false });
});
