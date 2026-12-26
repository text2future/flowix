'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

import { useSessionViewChannel, attachSessionViewCapture, useSessionScrollRecovery } from '@features/workspace/public/session-view-state-api';
import { useI18n } from '@/lib/i18n';
import { parentDirectoryPath, pathComparisonKey } from '@/lib/path';

import { files, mediaResources } from '@platform/tauri/client';
import type { SurfacePresentationUpdate, SurfaceState } from '@features/workspace/model/surface-contract';
import { workspaceSurfaceAppearance } from '@features/workspace/public/surface-api';
import videoCardPlaceholder from '@/assets/placeholder-video-card.jpg';
import { cachedImageSiblings, readImageSiblings } from './image-sibling-listing';
import { getNotebookVideoPreview } from './video-preview-cache';
import { WorkspaceSurfaceStateView } from './workspace-surface-state-view';

type MediaKind = 'image' | 'video';
type ReportPresentation = (update: SurfacePresentationUpdate) => void;
type PreviewProps = {
  filePath: string;
  notebookPath: string;
  retry: () => void;
  reportPresentation?: ReportPresentation;
};
const LOADING: SurfaceState = {
  status: 'loading', loadingMode: 'blocking', retainContent: false,
};

function filenameFromPath(filePath: string): string {
  return filePath.split(/[\\/]/).filter(Boolean).pop() ?? filePath;
}

function mediaError(filePath: string, retry: () => void, error?: unknown): SurfaceState {
  return {
    status: 'error',
    message: { key: 'document.file.unavailable', fallbackText: error instanceof Error ? error.message : filenameFromPath(filePath) },
    actions: [{ id: 'retry', label: { key: 'error.retry' }, enabled: true, run: retry }],
  };
}

/** Standalone previews use the same state UI; workspace hosts own its presentation. */
function MediaPreviewState({ filePath, state, reportPresentation, children }: {
  filePath: string; state: SurfaceState; reportPresentation?: ReportPresentation; children?: ReactNode;
}) {
  useEffect(() => {
    reportPresentation?.({ title: filenameFromPath(filePath), state });
  }, [filePath, reportPresentation, state]);
  return reportPresentation ? children : <WorkspaceSurfaceStateView
    state={state} appearance={workspaceSurfaceAppearance('media')} keepContentMounted>
    {children}
  </WorkspaceSurfaceStateView>;
}

function ImageSiblingNavigation({ filePath, directory, openImage }: {
  filePath: string; directory: string; openImage: (path: string) => void;
}) {
  const { t } = useI18n();
  const [listing, setListing] = useState(() => cachedImageSiblings(directory, filePath));
  useEffect(() => {
    const cached = cachedImageSiblings(directory, filePath);
    if (cached) {
      setListing(cached);
      return;
    }
    let cancelled = false;
    void readImageSiblings(directory).then((next) => {
      if (!cancelled) setListing(next);
    }).catch(() => {
      // The image can still be previewed when its directory cannot be listed.
    });
    return () => { cancelled = true; };
  }, [directory, filePath]);

  const index = listing?.indexByPath.get(pathComparisonKey(filePath));
  if (!listing || index === undefined || listing.paths.length < 2) return null;
  const { paths } = listing;
  const previous = paths[index - 1];
  const next = paths[index + 1];
  const buttonClass = 'inline-flex h-8 w-8 items-center justify-center rounded-lg text-[var(--foreground)] enabled:hover:bg-[var(--hover-bg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)] disabled:opacity-40';
  const previousLabel = t('document.image.previous');
  const nextLabel = t('document.image.next');
  return <div className="flex shrink-0 items-center justify-center gap-2 pb-4">
    <button type="button" className={buttonClass} aria-label={previousLabel} title={previousLabel}
      disabled={!previous} onClick={() => { if (previous) openImage(previous); }}>
      <ChevronLeft className="h-4 w-4" aria-hidden="true" />
    </button>
    <button type="button" className={buttonClass} aria-label={nextLabel} title={nextLabel}
      disabled={!next} onClick={() => { if (next) openImage(next); }}>
      <ChevronRight className="h-4 w-4" aria-hidden="true" />
    </button>
  </div>;
}

function ImageResourcePreview({ filePath, notebookPath, retry, reportPresentation, openImage }: PreviewProps & {
  openImage?: (path: string) => void;
}) {
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  useSessionScrollRecovery(scroller, `image:${filePath}`);
  const [src, setSrc] = useState<string | null>(null);
  const [state, setState] = useState<SurfaceState>(LOADING);
  const [useDataUrl, setUseDataUrl] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const source = useDataUrl ? files.readImage(filePath, notebookPath)
      : files.getImageAsset(filePath, notebookPath).then((asset) => asset
        ? `${files.toAssetUrl(asset.path)}?v=${asset.revision}`
        : null);
    void source.then((url) => {
      if (cancelled) return;
      if (url) setSrc(url);
      else setState(mediaError(filePath, retry));
    }).catch((error: unknown) => {
      if (!cancelled) setState(mediaError(filePath, retry, error));
    });
    return () => { cancelled = true; };
  }, [filePath, notebookPath, retry, useDataUrl]);

  const onImageError = () => {
    if (useDataUrl) {
      setState(mediaError(filePath, retry));
      return;
    }
    setSrc(null);
    setUseDataUrl(true);
  };

  return <MediaPreviewState filePath={filePath} state={state} reportPresentation={reportPresentation}>
    <div className="flex h-full w-full flex-col">
      <div ref={src ? setScroller : null} className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
        {src && <img src={src} alt={filenameFromPath(filePath)} decoding="async" className="block max-h-full max-w-full rounded-lg object-contain"
          onLoad={() => setState({ status: 'ready' })} onError={onImageError} />}
      </div>
      {openImage && <ImageSiblingNavigation filePath={filePath} directory={parentDirectoryPath(filePath, notebookPath)} openImage={openImage} />}
    </div>
  </MediaPreviewState>;
}

function VideoResourcePreview({ filePath, notebookPath, retry, reportPresentation }: PreviewProps) {
  const [state, setState] = useState<SurfaceState>(LOADING);
  const [authorized, setAuthorized] = useState(false);
  const recovery = useSessionViewChannel(`video:${filePath}`);
  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    let ready = false;
    const restore = () => {
      const saved = recovery?.read();
      if (saved?.kind === 'media') {
        video.currentTime = Number.isFinite(video.duration) ? Math.min(saved.currentTime, video.duration) : saved.currentTime;
        video.volume = saved.volume;
        video.muted = saved.muted;
        video.playbackRate = saved.playbackRate;
      }
      ready = true;
    };
    const capture = attachSessionViewCapture(recovery, () => ready ? ({ kind: 'media', currentTime: video.currentTime,
      volume: video.volume, muted: video.muted, playbackRate: video.playbackRate }) : null);
    const schedule = () => { if (ready) capture.schedule(); };
    video.addEventListener('loadedmetadata', restore);
    const events = ['timeupdate', 'seeked', 'volumechange', 'ratechange', 'pause'];
    events.forEach((event) => video.addEventListener(event, schedule));
    if (video.readyState >= 1) restore();
    return () => {
      video.removeEventListener('loadedmetadata', restore);
      events.forEach((event) => video.removeEventListener(event, schedule));
      capture.dispose();
    };
  }, [authorized, recovery]);
  const [poster, setPoster] = useState(videoCardPlaceholder);
  const src = useMemo(() => files.toAssetUrl(filePath), [filePath]);

  // Establish notebook access before mounting the native asset URL.
  useEffect(() => {
    let cancelled = false;
    const requestId = crypto.randomUUID();
    void mediaResources.get(filePath, notebookPath).then(() => {
      if (cancelled) return;
      setAuthorized(true);
      void getNotebookVideoPreview(filePath, notebookPath, requestId).then((preview) => {
        if (!cancelled && preview) setPoster(preview);
      }).catch(() => undefined);
    }).catch((error: unknown) => {
      if (!cancelled) setState(mediaError(filePath, retry, error));
    });
    return () => {
      cancelled = true;
      void mediaResources.cancelThumbnail(requestId).catch(() => undefined);
    };
  }, [filePath, notebookPath, retry]);

  return <MediaPreviewState filePath={filePath} state={state} reportPresentation={reportPresentation}>
    {authorized && <div className="flex h-full w-full items-center justify-center overflow-auto p-6">
      <video ref={videoRef} src={src} poster={poster} controls preload="metadata" playsInline
        className="media-resource-video block h-auto max-h-full max-w-full rounded-lg object-contain"
        aria-label={filenameFromPath(filePath)} onLoadedMetadata={() => setState({ status: 'ready' })}
        onError={() => setState(mediaError(filePath, retry))} />
    </div>}
  </MediaPreviewState>;
}

export function MediaResourceView({ filePath, notebookPath, resourceKind, reportPresentation, openImage }: {
  filePath: string; notebookPath: string | null; resourceKind: MediaKind; reportPresentation?: ReportPresentation;
  openImage?: (path: string) => void;
}) {
  const [retryCount, setRetryCount] = useState(0);
  const retry = useCallback(() => setRetryCount((count) => count + 1), []);
  const unavailableState = useMemo<SurfaceState>(() => ({
    status: 'unavailable', reason: 'unsupported',
    message: { key: 'document.file.unavailable', fallbackText: filenameFromPath(filePath) },
  }), [filePath]);
  const props = { filePath, notebookPath: notebookPath ?? '', retry, reportPresentation };
  const key = `${filePath}:${notebookPath}:${resourceKind}:${retryCount}`;
  return <div className="flex h-full min-w-0 flex-col bg-[var(--agent-bg,var(--document-bg))]">
    <div className="relative flex min-h-0 flex-1"><div className="min-w-0 flex-1">
      {!notebookPath ? <MediaPreviewState filePath={filePath} state={unavailableState} reportPresentation={reportPresentation} />
        : resourceKind === 'image' ? <ImageResourcePreview key={key} {...props} openImage={openImage} /> : <VideoResourcePreview key={key} {...props} />}
    </div></div>
  </div>;
}
