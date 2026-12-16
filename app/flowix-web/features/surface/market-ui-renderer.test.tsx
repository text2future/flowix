import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { MarketUiRenderer } from './market-ui-renderer';
import { skillMarketUi } from '@platform/tauri/client';
import { surfaceRenderPolicy } from './surface-render-policy';

const regionMocks = vi.hoisted(() => ({ client: 'mainland', account: null as null | 'mainland' | 'non_mainland' }));
vi.mock('@platform/tauri/client', () => ({
  skillMarketUi: { ensure: vi.fn() },
  product: { getInfo: async () => ({ cloudEnvironment: 'cn-staging' }) },
  files: { toAssetUrl: (path: string) => `asset://localhost/${encodeURIComponent(path)}` },
  cloud: { getState: async () => ({ revision: 1, authenticated: Boolean(regionMocks.account), account: regionMocks.account ? { user: { region: regionMocks.account } } : null }) },
  listenToCloudStateChanges: () => () => {},
}));
vi.mock('@/lib/i18n', () => ({
  useI18n: () => ({ language: 'zh-CN', t: (key: string) => key }),
  useRegionStore: (select: (state: { region: string }) => unknown) => select({ region: regionMocks.client }),
}));
vi.mock('./use-market-bridge', () => ({ useMarketBridge: vi.fn() }));

let host: HTMLDivElement;
let root: Root;
const context = { host: 'column-1' as const, viewId: 'market', focused: true, readOnly: false, policy: surfaceRenderPolicy('column-1', 'market') };
const path = '/Users/demo/skill-market-ui/prod/versions/1.0.0/index.html';
type PreparedMarketUi = Awaited<ReturnType<typeof skillMarketUi.ensure>>;
const installedPage: PreparedMarketUi = { entryPath: path, cached: false, apiBaseUrl: 'https://example.test/api' };
beforeEach(() => { vi.clearAllMocks(); regionMocks.client = 'mainland'; regionMocks.account = null; host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

it.each(['skills', 'templates'] as const)('shows a content spinner before preparing %s and until the iframe loads', async view => {
  let finish!: (page: PreparedMarketUi) => void;
  vi.mocked(skillMarketUi.ensure).mockReturnValueOnce(new Promise(resolve => { finish = page => resolve(page); }));
  await act(async () => root.render(<MarketUiRenderer view={view} context={context} />));
  expect(host.querySelector('[role="status"]')).not.toBeNull();
  expect(host.querySelector('iframe')).toBeNull();
  await act(async () => finish(installedPage));
  expect(host.querySelector('[role="status"]')).not.toBeNull();
  const frame = host.querySelector('iframe')!;
  expect(new URL(frame.src).searchParams.get('view')).toBe(view === 'templates' ? 'templates' : null);
  await act(async () => frame.dispatchEvent(new Event('load')));
  expect(host.querySelector('[role="status"]')).toBeNull();
});

it('falls back to the online market page when the local bundle cannot be prepared', async () => {
  vi.mocked(skillMarketUi.ensure).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(installedPage);
  await act(async () => root.render(<MarketUiRenderer view="skills" context={context} />));
  expect(host.querySelector('[role="status"]')).not.toBeNull();
  const frame = host.querySelector('iframe')!;
  expect(new URL(frame.src).searchParams.get('marketApiBase')).toBe('https://staging-cloud.flowix.cc');
  expect(new URL(frame.src).origin).toBe('https://skills.flowix.cc');
  expect(new URL(frame.src).searchParams.get('marketRegion')).toBe('non_mainland');
  expect(new URL(frame.src).pathname).toBe('/i/index');
  await act(async () => frame.dispatchEvent(new Event('load')));
  expect(host.querySelector('[role="status"]')).toBeNull();
});

it('opens a cached page without showing a loading overlay', async () => {
  vi.mocked(skillMarketUi.ensure).mockResolvedValue({ ...installedPage, cached: true });
  await act(async () => root.render(<MarketUiRenderer view="skills" context={context} />));
  expect(host.querySelector('iframe')).not.toBeNull();
  expect(host.querySelector('[role="status"]')).toBeNull();
});

it('always uses the non_mainland catalog region regardless of account or client region', async () => {
  regionMocks.client = 'mainland';
  vi.mocked(skillMarketUi.ensure).mockResolvedValue(installedPage);
  await act(async () => root.render(<MarketUiRenderer view="skills" context={context} />));
  expect(new URL(host.querySelector('iframe')!.src).searchParams.get('marketRegion')).toBe('non_mainland');
  regionMocks.account = 'mainland';
  await act(async () => { root.unmount(); root = createRoot(host); root.render(<MarketUiRenderer view="skills" context={context} />); });
  expect(new URL(host.querySelector('iframe')!.src).searchParams.get('marketRegion')).toBe('non_mainland');
});

it('switches tabs with click and keyboard while preserving visited panels', async () => {
  vi.mocked(skillMarketUi.ensure).mockResolvedValue(installedPage);
  await act(async () => root.render(<MarketUiRenderer view="templates" context={context} />));
  const tabs = host.querySelectorAll<HTMLButtonElement>('[role="tab"]');
  const templatesFrame = host.querySelector('iframe');
  expect(tabs).toHaveLength(3);
  expect(tabs[0].getAttribute('aria-selected')).toBe('true');
  expect(new URL(templatesFrame!.src).searchParams.get('marketTabs')).toBe('host');
  await act(async () => tabs[1].click());
  expect(tabs[1].getAttribute('aria-selected')).toBe('true');
  expect(templatesFrame?.closest('[role="tabpanel"]')).toHaveProperty('hidden', true);
  await act(async () => tabs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })));
  expect(tabs[0].getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(tabs[0]);
  expect(templatesFrame?.closest('[role="tabpanel"]')).toHaveProperty('hidden', false);
  expect(vi.mocked(skillMarketUi.ensure)).toHaveBeenCalledTimes(2);
});
