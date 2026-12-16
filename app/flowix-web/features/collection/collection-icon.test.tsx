import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { PROPERTY_ICON_OPTIONS } from '@features/document/properties/property-icons';
import { CollectionDatabaseIcon } from '@features/content/public/content-api';
import { CollectionIcon, CollectionResourceIcon } from './collection-icon';

const state = vi.hoisted(() => ({ summary: null as unknown }));

/** 自定义图标来自按需加载的图标表 (见 collection-icon.tsx 的 usePropertyIconSrc):
 *  渲染后要再放行几个微任务, 动态 import 的 then 才会把 src 写进 state。 */
const flushIconLookup = () => act(async () => { await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); });
vi.mock('./use-collection-summary', () => ({ useCollectionSummary: () => [state.summary] }));

it('uses the same defaults in headers and tree rows, with persisted custom icons taking precedence', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  try {
    state.summary = { views: [{ domain: 'work_documents' }], properties: {} };
    await act(async () => root.render(<>
      <div data-header><CollectionIcon defaultIcon="database" /></div>
      <div data-tree><CollectionResourceIcon filePath="/book/a.index.yaml" notebookPath="/book" /></div>
      <div data-reference><CollectionDatabaseIcon /></div>
    </>));
    const reference = host.querySelector('[data-reference] svg')?.innerHTML;
    expect(reference).toBeTruthy();
    expect(host.querySelector('[data-header] svg')?.innerHTML).toBe(reference);
    expect(host.querySelector('[data-tree] svg')?.innerHTML).toBe(reference);
    const icon = PROPERTY_ICON_OPTIONS[0]!;
    state.summary = { views: [{ domain: 'notes' }], properties: { icon: { type: 'Text', value: icon.value } } };
    await act(async () => root.render(<CollectionResourceIcon filePath="/book/a.index.yaml" notebookPath="/book" />));
    await vi.waitFor(() => expect(host.querySelector('img')?.getAttribute('src')).toBe(icon.src));
    expect(host.querySelector('svg')).toBeNull();
    state.summary = { views: [{ domain: 'notes' }], properties: {} };
    await act(async () => root.render(<CollectionResourceIcon filePath="/book/a.index.yaml" notebookPath="/book" />));
    await flushIconLookup();
    expect(host.querySelector('img')).toBeNull();
    expect(host.querySelector('svg')).not.toBeNull();
  } finally { await act(async () => root.unmount()); }
});
