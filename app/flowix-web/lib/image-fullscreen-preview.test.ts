import { afterEach, describe, expect, it } from 'vitest';
import { showFullscreenImagePreview } from '@/lib/image-fullscreen-preview';

// <dialog> 的 showModal/close 由 vitest.setup.ts 全局打桩。
// jsdom 开了 pretendToBeVisual，rAF 是真实帧节拍（~16ms/帧）。

function queryPreviewDialog(): HTMLDialogElement | null {
  return document.querySelector('dialog.image-fullscreen-preview');
}

function queryPreviewImage(): HTMLImageElement | null {
  return document.querySelector('img.image-fullscreen-preview__image');
}

function queryLoading(): HTMLElement | null {
  return document.querySelector('.image-fullscreen-preview__loading');
}

// startImageLoad 在双 rAF 后才赋 src。jsdom 开了 pretendToBeVisual，rAF 按
// 真实帧节拍（~16ms）走，固定时长的 setTimeout 等待会与帧节拍竞态；这里
// 直接等 4 个真实帧，再补一个宏任务让 loader 的 promise 链走完。
const flushPreviewFrames = async (): Promise<void> => {
  for (let i = 0; i < 4; i += 1) {
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()));
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
};

afterEach(() => {
  document.body.replaceChildren();
});

describe('showFullscreenImagePreview', () => {
  it('opens the dialog with zh-CN labels, hidden image, and visible loading state', async () => {
    const source = 'data:image/png;base64,abc';
    showFullscreenImagePreview({ source, alt: '截图' }, 'zh-CN');

    const dialog = queryPreviewDialog();
    expect(dialog).not.toBeNull();
    expect(dialog?.open).toBe(true);
    expect(dialog?.getAttribute('aria-label')).toBe('图片预览');

    const close = dialog?.querySelector('button.image-fullscreen-preview__close');
    expect(close?.getAttribute('aria-label')).toBe('关闭图片预览');
    expect(queryLoading()?.textContent).toContain('图片加载中…');

    const image = queryPreviewImage();
    expect(image?.hidden).toBe(true);
    expect(image?.alt).toBe('截图');
    expect(image?.getAttribute('src')).toBeNull();

    await flushPreviewFrames();
    expect(image?.getAttribute('src')).toBe(source);
  });

  it('uses en-US labels when the language is en-US', () => {
    showFullscreenImagePreview({ source: 'x.png', alt: '' }, 'en-US');

    const dialog = queryPreviewDialog();
    expect(dialog?.getAttribute('aria-label')).toBe('Image preview');
    expect(dialog?.querySelector('button.image-fullscreen-preview__close')?.getAttribute('aria-label'))
      .toBe('Close image preview');
    // alt 为空时回退到预览标签，保证大图有可读替代文本。
    expect(queryPreviewImage()?.alt).toBe('Image preview');
    expect(queryLoading()?.textContent).toContain('Loading image…');
  });

  it('removes the dialog when the close button is clicked', () => {
    showFullscreenImagePreview({ source: 'x.png' }, 'zh-CN');
    expect(queryPreviewDialog()).not.toBeNull();

    const close = document.querySelector('button.image-fullscreen-preview__close');
    expect(close).not.toBeNull();
    close!.dispatchEvent(new MouseEvent('click', { bubbles: false }));

    expect(queryPreviewDialog()).toBeNull();
  });

  it('removes the dialog when the backdrop or the image itself is clicked', () => {
    showFullscreenImagePreview({ source: 'x.png' }, 'zh-CN');
    const dialog = queryPreviewDialog();
    expect(dialog).not.toBeNull();

    // 图片（含 PNG 透明边距区域）点击也关闭：蒙层和图片都不留死区。
    const image = queryPreviewImage();
    image!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(queryPreviewDialog()).toBeNull();

    showFullscreenImagePreview({ source: 'x.png' }, 'zh-CN');
    const dialogAgain = queryPreviewDialog();
    dialogAgain!.dispatchEvent(new MouseEvent('click', { bubbles: false }));
    expect(queryPreviewDialog()).toBeNull();
  });

  it('uses the sized loader source and falls back when it fails', async () => {
    const sizedLoaderCalls: number[] = [];
    showFullscreenImagePreview({
      source: 'thumb.png',
      sizedLoader: (maxDimension) => {
        sizedLoaderCalls.push(maxDimension);
        return Promise.reject(new Error('network'));
      },
    }, 'zh-CN');
    await flushPreviewFrames();

    // 加载失败回退到已就绪的缩略源。
    expect(sizedLoaderCalls).toHaveLength(1);
    expect(sizedLoaderCalls[0]).toBeGreaterThan(0);
    expect(queryPreviewImage()?.getAttribute('src')).toBe('thumb.png');
  });

  it('falls back to the initial source when the sized loader returns null', async () => {
    showFullscreenImagePreview({
      source: 'thumb.png',
      sizedLoader: () => Promise.resolve(null),
    }, 'zh-CN');
    await flushPreviewFrames();

    expect(queryPreviewImage()?.getAttribute('src')).toBe('thumb.png');
  });
});
