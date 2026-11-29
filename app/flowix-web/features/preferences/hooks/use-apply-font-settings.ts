'use client';

import { useEffect } from 'react';
import { DOCUMENT_WIDTH_FULL_THRESHOLD, type FormatConfig } from '@/lib/constants';
import {
  ensureDownloadedFontRegistered,
  getFontOptionById,
  getFontOptionByValue,
  isDownloadableFont,
} from '@features/preferences/font-cache';

/**
 * 将用户在「Preferences → Format」中选择的字体/字号/行间距/首行缩进/文档宽度写入 :root
 * 的 CSS 变量。
 *
 * 变量写入 :root 是为了 hook 点稳定, 但消费方 (css/editor.css 的
 * .markdown-editor .ProseMirror) 是唯一应用这些变量的地方 ——
 * 不再写到 body / html, 因此这些设置只影响 Tiptap 编辑器内容区,
 * 不会泄漏到 MemoList、shadcn 按钮等其它 UI 文本。
 *
 * 与之配套的变量定义在 css/index.css :
 *   --editor-font-family
 *   --editor-font-size
 *   --editor-line-height
 *   --editor-block-base-spacing
 *   --editor-first-line-indent
 *   --editor-document-width
 *   --editor-document-padding-width
 *
 * 调用方: app.tsx (主窗口 + 偏好设置窗口都会挂载, 因此跨窗口都会立即响应)。
 */
export function useApplyFontSettings(format: FormatConfig | undefined) {
  useEffect(() => {
    if (!format) return;
    const font = getFontOptionById(format.fontId) ?? getFontOptionByValue(format.fontFamily);
    if (!font || !isDownloadableFont(font)) return;
    ensureDownloadedFontRegistered(font.id).catch((error) => {
      console.warn('Failed to register downloaded font:', error);
    });
  }, [format?.fontId, format?.fontFamily]);

  useEffect(() => {
    if (!format) return;
    const root = document.documentElement;
    if (format.fontFamily) {
      // Emoji must be considered before platform emoji fonts even when a user
      // selects a custom document font. This face only covers emoji codepoints,
      // so placing it first leaves ordinary text to the selected font stack.
      root.style.setProperty('--editor-font-family', `'Flowix Small Emoji', ${format.fontFamily}`);
    }
    if (typeof format.fontSize === 'number' && !Number.isNaN(format.fontSize)) {
      root.style.setProperty('--editor-font-size', `${format.fontSize}px`);
    }
    if (typeof format.lineHeight === 'number' && !Number.isNaN(format.lineHeight)) {
      root.style.setProperty('--editor-line-height', String(format.lineHeight));
    }
    if (typeof format.blockBaseSpacing === 'number' && Number.isFinite(format.blockBaseSpacing)) {
      root.style.setProperty('--editor-block-base-spacing', String(format.blockBaseSpacing));
    }
    root.style.setProperty('--editor-first-line-indent', format.firstLineIndent === 2 ? '2em' : '0em');
    if (typeof format.documentWidth === 'number' && !Number.isNaN(format.documentWidth)) {
      const fullWidth = format.documentWidth > DOCUMENT_WIDTH_FULL_THRESHOLD;
      root.style.setProperty(
        '--editor-document-width',
        fullWidth ? 'none' : `${format.documentWidth}px`,
      );
      // max-width uses "none" for full width; padding needs a numeric length.
      root.style.setProperty('--editor-document-padding-width', fullWidth ? '100cqi' : `${format.documentWidth}px`);
    }
  }, [format?.fontFamily, format?.fontSize, format?.lineHeight, format?.blockBaseSpacing, format?.firstLineIndent, format?.documentWidth]);
}
