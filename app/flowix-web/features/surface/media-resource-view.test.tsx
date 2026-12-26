import { getSessionId } from '../workspace/public/session-api';
import { sessionFor } from '../workspace/model/workspace-session';
import { SessionViewRecoveryContext, createSessionViewChannel } from '@features/workspace/public/session-view-state-api';
import { useWorkspaceSessionStore } from '@features/workspace/store/workspace-session-store';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SurfacePresentationUpdate } from '@features/workspace/model/surface-contract';
import { MediaResourceView } from './media-resource-view';

const mocks = vi.hoisted(() => ({
  getImageAsset: vi.fn(), readImage: vi.fn(), getDirChildren: vi.fn(), toAssetUrl: vi.fn(), mediaGet: vi.fn(), cancelThumbnail: vi.fn(),
}));
vi.mock('@platform/tauri/client', () => ({
  files: { getImageAsset: mocks.getImageAsset, readImage: mocks.readImage, getDirChildren: mocks.getDirChildren, toAssetUrl: mocks.toAssetUrl },
  mediaResources: { get: mocks.mediaGet, cancelThumbnail: mocks.cancelThumbnail },
}));
vi.mock('./video-preview-cache', () => ({ getNotebookVideoPreview: vi.fn().mockResolvedValue(null) }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

let host: HTMLDivElement;
let root: Root;
let updates: SurfacePresentationUpdate[];
const reportPresentation = (update: SurfacePresentationUpdate) => updates.push(update);

function latestState() {
  const stateUpdates = updates.filter((update) => update.state);
  return stateUpdates[stateUpdates.length - 1]?.state;
}

async function render(filePath: string, openImage?: (path: string) => void) {
  await act(async () => root.render(<MediaResourceView filePath={filePath} notebookPath="/book" resourceKind="image"
    reportPresentation={reportPresentation} openImage={openImage} />));
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getImageAsset.mockImplementation(async (path: string) => ({ path, revision: '1-2' }));
  mocks.toAssetUrl.mockImplementation((path: string) => `asset://localhost${path}`);
  mocks.cancelThumbnail.mockResolvedValue(undefined);
  host = document.createElement('div');
  root = createRoot(host);
  updates = [];
});

afterEach(async () => {
  await act(async () => root.unmount());
});

describe('media resource presentation', () => {
  it('publishes loading, error, retry and ready after the image is loaded', async () => {
    const first = deferred<never>();
    const second = deferred<{ path: string; revision: string }>();
    mocks.getImageAsset.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await render('/book/photo.png');
    expect(latestState()?.status).toBe('loading');

    await act(async () => first.reject(new Error('read failed')));
    expect(latestState()?.status).toBe('error');
    const errorState = latestState();
    const retry = errorState && (errorState.status === 'error' || errorState.status === 'unavailable')
      ? errorState.actions?.find((action) => action.id === 'retry')
      : undefined;
    expect(retry).toBeDefined();
    await act(async () => retry?.run());
    await act(async () => second.resolve({ path: '/book/photo.png', revision: '3-4' }));

    const image = host.querySelector('img');
    expect(image?.getAttribute('src')).toBe('asset://localhost/book/photo.png?v=3-4');
    await act(async () => image!.dispatchEvent(new Event('load')));
    expect(latestState()?.status).toBe('ready');
    expect(mocks.getImageAsset).toHaveBeenCalledTimes(2);
    expect(mocks.readImage).not.toHaveBeenCalled();
  });

  it('ignores an image read that finishes after switching to another file', async () => {
    const stale = deferred<{ path: string; revision: string }>();
    const current = deferred<{ path: string; revision: string }>();
    mocks.getImageAsset.mockReturnValueOnce(stale.promise).mockReturnValueOnce(current.promise);
    await render('/book/old.png');
    await render('/book/new.png');

    await act(async () => stale.resolve({ path: '/book/old.png', revision: '1-2' }));
    expect(host.querySelector('img')).toBeNull();
    await act(async () => current.resolve({ path: '/book/new.png', revision: '2-3' }));
    expect(host.querySelector('img')?.alt).toBe('new.png');
    expect(updates.some((update) => update.title === 'old.png' && update.state?.status === 'ready')).toBe(false);
  });

  it('falls back to the data URL when the asset cannot be displayed', async () => {
    mocks.readImage.mockResolvedValueOnce('data:image/svg+xml;base64,abc');
    await render('/book/fallback.svg');
    const assetImage = host.querySelector('img')!;
    expect(mocks.readImage).not.toHaveBeenCalled();
    await act(async () => assetImage.dispatchEvent(new Event('error')));
    const fallbackImage = host.querySelector('img')!;
    expect(fallbackImage.getAttribute('src')).toBe('data:image/svg+xml;base64,abc');
    expect(mocks.readImage).toHaveBeenCalledWith('/book/fallback.svg', '/book');
    await act(async () => fallbackImage.dispatchEvent(new Event('load')));
    expect(latestState()?.status).toBe('ready');
  });

  it('reports an unavailable image without loading an asset when authorization fails', async () => {
    mocks.getImageAsset.mockResolvedValueOnce(null);
    await render('/book/missing.png');
    expect(latestState()?.status).toBe('error');
    expect(mocks.toAssetUrl).not.toHaveBeenCalled();
    expect(mocks.readImage).not.toHaveBeenCalled();
  });
});

describe('image sibling navigation', () => {
  const entry = (name: string, type = 'document', directory = '/book/assets') => ({
    name, type, fullPath: `${directory}/${name}`,
  });

  it('opens adjacent images in filename order and disables arrows at the ends', async () => {
    const openImage = vi.fn();
    mocks.getDirChildren.mockResolvedValue([
      entry('10.webp'), entry('3.png', 'folder'), entry('2.JPG'), entry('4.mp4'), entry('1.svg'),
    ]);
    await render('/book/assets/2.JPG', openImage);
    expect(mocks.getDirChildren).toHaveBeenCalledWith('/book/assets');
    const [previous, next] = host.querySelectorAll('button');
    expect(previous.disabled).toBe(false);
    expect(next.disabled).toBe(false);
    previous.click();
    next.click();
    expect(openImage.mock.calls).toEqual([['/book/assets/1.svg'], ['/book/assets/10.webp']]);

    await render('/book/assets/1.svg', openImage);
    expect(host.querySelectorAll('button')[0].disabled).toBe(true);
    await render('/book/assets/10.webp', openImage);
    expect(host.querySelectorAll('button')[1].disabled).toBe(true);
    expect(mocks.getDirChildren).toHaveBeenCalledTimes(1);
    expect(mocks.getImageAsset.mock.calls.map(([path]) => path)).toEqual([
      '/book/assets/2.JPG', '/book/assets/1.svg', '/book/assets/10.webp',
    ]);
    expect(mocks.readImage).not.toHaveBeenCalled();
  });

  it('keeps the image preview available with a single image or a directory read failure', async () => {
    const openImage = vi.fn();
    mocks.getDirChildren.mockResolvedValueOnce([entry('1.svg', 'document', '/book/single')])
      .mockRejectedValueOnce(new Error('listing failed'));
    await render('/book/single/1.svg', openImage);
    expect(host.querySelector('button')).toBeNull();
    await render('/book/other/2.png', openImage);
    expect(host.querySelector('button')).toBeNull();
    expect(host.querySelector('img')?.alt).toBe('2.png');
  });

  it('reuses a pending read within a folder and refreshes an expired listing', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    try {
      const directory = '/book/refresh';
      const first = entry('1.png', 'document', directory);
      const second = entry('2.png', 'document', directory);
      const pending = deferred<(typeof first)[]>();
      const openImage = vi.fn();
      mocks.getDirChildren.mockReturnValueOnce(pending.promise).mockResolvedValueOnce([first]);
      await render(first.fullPath, openImage);
      await render(second.fullPath, openImage);
      expect(mocks.getDirChildren).toHaveBeenCalledTimes(1);
      await act(async () => pending.resolve([first, second]));
      expect(host.querySelectorAll('button')[1].disabled).toBe(true);

      clock.mockReturnValue(7_000);
      await render(first.fullPath, openImage);
      expect(mocks.getDirChildren).toHaveBeenCalledTimes(2);
      expect(host.querySelector('button')).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });
});


describe('media session recovery', () => {
  it('restores metadata only after video authorization and metadata are ready', async () => {
    useWorkspaceSessionStore.getState().reset();
    useWorkspaceSessionStore.getState().commitTarget(getSessionId(1), { kind: 'external', path: '/book/video.mp4', scopePath: '/book', transitionId: null });
    const entryId = sessionFor(useWorkspaceSessionStore.getState(), 1).navigation.current!.id;
    const channel = createSessionViewChannel(1, entryId, 'video:/book/video.mp4');
    const saved = { kind: 'media' as const, currentTime: 30, volume: 0.4, muted: true, playbackRate: 1.5 };
    channel.write(saved);
    mocks.mediaGet.mockResolvedValue({}); mocks.toAssetUrl.mockReturnValue('asset://video');
    const renderVideo = () => <SessionViewRecoveryContext.Provider value={{ sessionId: 1, entryId }}>
      <MediaResourceView filePath="/book/video.mp4" notebookPath="/book" resourceKind="video" />
    </SessionViewRecoveryContext.Provider>;
    await act(async () => root.render(renderVideo()));
    const video = host.querySelector('video')!;
    expect(video.currentTime).toBe(0);
    Object.defineProperty(video, 'duration', { configurable: true, value: 20 });
    await act(async () => video.dispatchEvent(new Event('loadedmetadata')));
    expect(video.currentTime).toBe(20); expect(video.volume).toBe(0.4);
    expect(video.muted).toBe(true); expect(video.playbackRate).toBe(1.5);
    expect(video.paused).toBe(true);
    video.currentTime = 12;
    await act(async () => root.render(null));
    expect(channel.read()).toEqual({ ...saved, currentTime: 12 });
  });

  it('preserves saved progress if the video is unmounted before metadata loads', async () => {
    useWorkspaceSessionStore.getState().reset();
    useWorkspaceSessionStore.getState().commitTarget(getSessionId(0), { kind: 'external', path: '/book/video.mp4', scopePath: '/book', transitionId: null });
    const entryId = sessionFor(useWorkspaceSessionStore.getState(), 0).navigation.current!.id;
    const channel = createSessionViewChannel(0, entryId, 'video:/book/video.mp4');
    const saved = { kind: 'media' as const, currentTime: 80, volume: 0.8, muted: false, playbackRate: 1 };
    channel.write(saved); mocks.mediaGet.mockResolvedValue({});
    await act(async () => root.render(<SessionViewRecoveryContext.Provider value={{ sessionId: 0, entryId }}>
      <MediaResourceView filePath="/book/video.mp4" notebookPath="/book" resourceKind="video" />
    </SessionViewRecoveryContext.Provider>));
    expect(host.querySelector('video')).not.toBeNull();
    await act(async () => root.render(null));
    expect(channel.read()).toEqual(saved);
  });
});
