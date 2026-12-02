import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it } from 'vitest';
import { CustomComponentBlock, readComponentHeightMessage } from './custom-component-block';
import { COMPONENT_HEIGHT_MESSAGE, componentAutoHeightDocument } from './custom-component-format';

const component = (html: string) => ({ id: 'c1', name: 'Demo', version: 1, html });

function mountEditor(html: string) {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [StarterKit, CustomComponentBlock],
    content: { type: 'doc', content: [{ type: 'customComponentBlock', attrs: component(html) }, { type: 'paragraph' }] },
  });
  const preview = element.querySelector<HTMLIFrameElement>('.custom-component-block__preview')!;
  return { editor, preview, element };
}

describe('custom component preview iframe', () => {
  it('keeps the sandbox constant whether or not the component declares a height', () => {
    // 以前 sandbox 的取值取决于「作者有没有写 data-flowix-preview-height」：
    // 有高度走 ''，没高度走 allow-same-origin。一个可选属性不该换安全边界。
    const fixed = mountEditor('<div data-flowix-preview-height="300">fixed</div>');
    const auto = mountEditor('<div>auto</div>');
    try {
      expect(fixed.preview.getAttribute('sandbox')).toBe('allow-scripts');
      expect(auto.preview.getAttribute('sandbox')).toBe('allow-scripts');
      expect(fixed.preview.getAttribute('sandbox')).not.toContain('allow-same-origin');
      expect(auto.preview.getAttribute('sandbox')).not.toContain('allow-same-origin');
      expect(fixed.preview.style.height).toBe('300px');
      // 未上报高度前先占位并隐藏，避免画出兜底高度的跳动。
      expect(auto.preview.style.height).toBe('256px');
      expect(auto.preview.style.opacity).toBe('0');
    } finally {
      fixed.editor.destroy();
      fixed.element.remove();
      auto.editor.destroy();
      auto.element.remove();
    }
  });

  it('measures itself inside the sandboxed document instead of reaching across', () => {
    const srcdoc = componentAutoHeightDocument('<div>hello</div>');
    expect(srcdoc).toContain(COMPONENT_HEIGHT_MESSAGE);
    expect(srcdoc).toContain('ResizeObserver');
    // 不透明源下 parent 是唯一通道；文档不该依赖 contentDocument 的存在。
    expect(srcdoc).toContain('parent.postMessage');
  });
});

describe('readComponentHeightMessage', () => {
  const frameWindow = { name: 'frame' } as unknown as Window;

  it('accepts a height reported by the preview frame itself', () => {
    const event = { source: frameWindow, data: { type: COMPONENT_HEIGHT_MESSAGE, height: 123.4 } };
    expect(readComponentHeightMessage(event, frameWindow)).toBe(124);
  });

  it('ignores messages from any other window', () => {
    const event = { source: { name: 'elsewhere' } as unknown as Window, data: { type: COMPONENT_HEIGHT_MESSAGE, height: 900 } };
    expect(readComponentHeightMessage(event, frameWindow)).toBeNull();
    expect(readComponentHeightMessage(event, null)).toBeNull();
  });

  it('ignores foreign message shapes and clamps the rest', () => {
    expect(readComponentHeightMessage({ source: frameWindow, data: { type: 'other', height: 300 } }, frameWindow)).toBeNull();
    expect(readComponentHeightMessage({ source: frameWindow, data: null }, frameWindow)).toBeNull();
    expect(readComponentHeightMessage({ source: frameWindow, data: { type: COMPONENT_HEIGHT_MESSAGE, height: 'tall' } }, frameWindow)).toBeNull();
    expect(readComponentHeightMessage({ source: frameWindow, data: { type: COMPONENT_HEIGHT_MESSAGE, height: 99999 } }, frameWindow)).toBe(4096);
    expect(readComponentHeightMessage({ source: frameWindow, data: { type: COMPONENT_HEIGHT_MESSAGE, height: -5 } }, frameWindow)).toBe(1);
  });
});
