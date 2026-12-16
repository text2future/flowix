import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { LoaderCircle } from 'lucide-react';
import { files, product, skillMarketUi } from '@platform/tauri/client';
import { pluginMarketUi } from '@platform/tauri/client/notebook-plugin';
import { useI18n } from '@/lib/i18n';
import { createLogger } from '@/lib/logger';
import { marketUiAssetUrl, type MarketUiView } from '@shared/lib/market-ui-url';
import { connectWebFrameScrollbar } from '@shared/ui/web-frame-scrollbar';
import { skillMarketOriginForUrl } from './skill-market-origin';
import { useMarketBridge } from './use-market-bridge';
import type { WorkspaceSurfaceRenderContext } from './workspace-surface-renderer-contract';

const logger = createLogger('market-ui');

/**
 * 市场目录统一走海外（non_mainland）：mainland 目录暂未发布知识库模板，
 * 资源下载走 download.flowix.cc（R2）。网页端静态市场页已同步此默认。
 */
const MARKET_REGION = 'non_mainland' as const;

function onlineMarketPageUrl(language: 'zh-CN' | 'en-US', view: 'skills' | 'templates', marketRegion: 'mainland' | 'non_mainland', cloudEnvironment: string): string {
  const entry = new URL(language === 'en-US' ? 'https://skills.flowix.cc/i/en/index' : 'https://skills.flowix.cc/i/index');
  entry.searchParams.set('marketRegion', marketRegion);
  entry.searchParams.set('marketTabs', 'host');
  entry.searchParams.set('marketApiBase', cloudEnvironment === 'prod'
    ? 'https://cloud.flowix.cc' : 'https://staging-cloud.flowix.cc');
  if (view === 'templates') entry.searchParams.set('view', view);
  return entry.href;
}

const MARKET_TABS = [
  { view: 'templates', label: 'memo.fileTree.knowledgeBase' },
  { view: 'skills', label: 'memo.fileTree.marketSkills' },
  { view: 'plugins', label: 'memo.fileTree.plugins' },
] as const;

export function MarketUiRenderer({ view, context }: { view: MarketUiView; context: WorkspaceSurfaceRenderContext }) {
  return <MarketUiPage key={view} initialView={view} context={context} />;
}

function MarketUiPage({ initialView, context }: { initialView: MarketUiView; context: WorkspaceSurfaceRenderContext }) {
  const { t } = useI18n();
  const id = useId();
  const [activeView, setActiveView] = useState(initialView);
  const [openedViews, setOpenedViews] = useState<MarketUiView[]>([initialView]);
  const buttons = useRef<Array<HTMLButtonElement | null>>([]);

  function select(view: MarketUiView) {
    setActiveView(view);
    setOpenedViews(views => views.includes(view) ? views : [...views, view]);
  }

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = MARKET_TABS.length - 1;
    const target = event.key === 'ArrowRight' ? (index + 1) % MARKET_TABS.length
      : event.key === 'ArrowLeft' ? (index + last) % MARKET_TABS.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
    if (target === null) return;
    event.preventDefault();
    select(MARKET_TABS[target].view);
    buttons.current[target]?.focus();
  }

  return (
    <div className="h-full min-h-0 w-full bg-[var(--document-bg,var(--background))]">
      <div className="flex h-full min-h-0 w-full flex-col">
        <div role="tablist" aria-label={t('memo.fileTree.market')} className="mx-auto flex w-[calc(100%-24px)] max-w-[1000px] shrink-0 gap-5 overflow-x-auto px-5 pb-2 pt-4 sm:gap-7 sm:px-6">
          {MARKET_TABS.map(({ view, label }, index) => (
            <button
              key={view}
              ref={button => { buttons.current[index] = button; }}
              type="button"
              role="tab"
              id={`${id}-tab-${view}`}
              aria-controls={`${id}-panel-${view}`}
              aria-selected={view === activeView}
              tabIndex={view === activeView ? 0 : -1}
              onClick={() => select(view)}
              onKeyDown={event => handleTabKey(event, index)}
              className="shrink-0 whitespace-nowrap rounded-sm px-0.5 py-1 text-xl font-bold leading-tight text-[var(--muted-foreground)] transition-colors hover:text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)] aria-selected:text-[var(--foreground)] sm:text-2xl"
            >{t(label)}</button>
          ))}
        </div>
        {MARKET_TABS.map(({ view }) => (
          <div
            key={view}
            id={`${id}-panel-${view}`}
            role="tabpanel"
            aria-labelledby={`${id}-tab-${view}`}
            hidden={view !== activeView}
            className="min-h-0 flex-1"
          >
            {openedViews.includes(view) && <MarketUiPanel view={view} active={view === activeView} context={context} />}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The view opens before native resource preparation; its loading belongs to the content area. */
function MarketUiPanel({ view, active, context }: { view: MarketUiView; active: boolean; context: WorkspaceSurfaceRenderContext }) {
  const { t, language } = useI18n();
  const marketRegion = MARKET_REGION;
  const [attempt, setAttempt] = useState(0);
  const requestKey = `${language}:${view}:${marketRegion}:${attempt}`;
  const [page, setPage] = useState<{ key: string; url: string | null; ready: boolean; loaded: boolean; failed: boolean }>({ key: requestKey, url: null, ready: false, loaded: false, failed: false });
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const current = page.key === requestKey;
  const url = current ? page.url : null;
  const failed = current && page.failed;
  const loading = !current || (!page.ready && !failed);
  const title = t(view === 'skills' ? 'agent.empty.skillMarket' : view === 'templates' ? 'memo.fileTree.knowledgeBase' : 'memo.fileTree.plugins');
  const retry = useCallback(() => setAttempt(value => value + 1), []);

  useEffect(() => {
    let active = true;
    setPage({ key: requestKey, url: null, ready: false, loaded: false, failed: false });
    const ensure = view === 'plugins' ? pluginMarketUi.ensure : skillMarketUi.ensure;
    void ensure(language).then(result => {
      if (!active) return;
      const entry = marketUiAssetUrl(files.toAssetUrl(result.entryPath));
      entry.searchParams.set('marketApiBase', result.apiBaseUrl);
      entry.searchParams.set('marketTabs', 'host');
      if (view !== 'plugins') {
        entry.searchParams.set('marketRegion', marketRegion);
      }
      if (view !== 'skills') entry.searchParams.set('view', view);
      setPage({ key: requestKey, url: entry.href, ready: result.cached, loaded: false, failed: false });
    }).catch(async error => {
      if (!active) return;
      logger.warn('Failed to prepare market UI', { view, error: String(error) });
      if (view !== 'plugins') {
        const info = await product.getInfo().catch(() => null);
        if (!active) return;
        if (info) {
          const url = onlineMarketPageUrl(language, view, marketRegion, info.cloudEnvironment);
          setPage({ key: requestKey, url, ready: false, loaded: false, failed: false });
          return;
        }
      }
      setPage({ key: requestKey, url: null, ready: false, loaded: false, failed: true });
    });
    return () => { active = false; };
  }, [requestKey, language, view, marketRegion]);

  const markReady = useCallback(() => {
    setPage(value => value.key === requestKey ? { ...value, ready: true, failed: false } : value);
  }, [requestKey]);
  useMarketBridge({ iframeRef, origin: url ? skillMarketOriginForUrl(url) : null, currentUrl: url ?? '', reloadToken: attempt, language, view, onReady: markReady });

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe || !url) return;
    return connectWebFrameScrollbar(iframe);
  }, [url, attempt]);

  useEffect(() => {
    if (!url || page.loaded) return;
    const timeout = window.setTimeout(() => setPage(value => value.key === requestKey ? { ...value, failed: true } : value), 15_000);
    return () => window.clearTimeout(timeout);
  }, [url, page.loaded, requestKey]);

  const reportPresentation = context.reportPresentation;
  useEffect(() => {
    if (!active) return;
    reportPresentation?.({ title: t('memo.fileTree.market'), state: loading
      ? { status: 'loading', loadingMode: 'background', retainContent: true }
      : { status: 'ready' } });
  }, [active, t, loading, reportPresentation]);

  return (
    <div className="relative h-full min-h-0 w-full bg-[var(--document-bg,var(--background))]" aria-busy={loading}>
      {url && <iframe
        key={`${requestKey}:${url}`}
        ref={iframeRef}
        src={url}
        title={title}
        className="h-full w-full border-0"
        onLoad={() => {
          setPage(value => value.key === requestKey ? { ...value, ready: true, loaded: true, failed: false } : value);
          markReady();
        }}
        onError={() => setPage(value => value.key === requestKey ? { ...value, failed: true } : value)}
        referrerPolicy="no-referrer"
      />}
      {loading && <div className="absolute inset-0 flex items-center justify-center bg-[var(--document-bg,var(--background))]" role="status" aria-label={t('memo.fileTree.loading')}>
        <LoaderCircle className="h-6 w-6 flowix-spin text-[var(--muted-foreground)]" aria-hidden="true" />
      </div>}
      {failed && <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[var(--document-bg,var(--background))] text-sm text-[var(--muted-foreground)]">
        <p>{language === 'en-US' ? 'Unable to load this page. Please retry.' : '页面加载失败，请重试。'}</p>
        <button type="button" onClick={retry} className="rounded-md border border-[var(--border)] px-3 py-1.5 text-[var(--foreground)]">{language === 'en-US' ? 'Retry' : '重试'}</button>
      </div>}
    </div>
  );
}
