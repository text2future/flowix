import { createElement, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { I18nProvider } from '@/lib/i18n';
import { getCurrentAppLanguage } from '@features/preferences/public/runtime-api';

/**
 * 编辑器是原生 DOM 环境，共享的 PropertyIconPickerPanel 是 React 组件，
 * 这里只负责「独立 React root + 当前语言 Provider」这层挂载胶水：
 * 面板用 useI18n 取文案，不套 Provider 会回退到默认语言。
 *
 * 面板本身是**动态加载**的：它依赖 property-icons 那张 1414 条目的图标 URL 表
 * (~148KB gzip)，而打开笔记时并不需要。挂载点先给出 host，面板到手后再 paint;
 * 期间用户看到的是已经展开的空菜单（面板加载与菜单动画同时进行）。
 */
interface IconPickerPanelProps {
  value: string;
  onSelect: (next: string) => void;
}

type IconPickerPanelComponent = ComponentType<IconPickerPanelProps>;

let PickerPanel: IconPickerPanelComponent | null = null;
let panelLoading: Promise<void> | null = null;

function ensureIconPickerPanel(): Promise<void> {
  if (PickerPanel) return Promise.resolve();
  if (!panelLoading) {
    panelLoading = import('@features/document/public/property-display-api')
      .then((module) => {
        PickerPanel = module.PropertyIconPickerPanel;
      })
      .catch(() => {
        // 面板加载失败就保持空菜单: 属性行本身仍然可编辑/可清空。
        panelLoading = null;
      });
  }
  return panelLoading;
}

export interface MountedIconPickerMenu {
  readonly host: HTMLElement;
  render: (value: string) => void;
  unmount: () => void;
}

export function mountIconPickerMenu(options: {
  onSelect: (next: string) => void;
}): MountedIconPickerMenu {
  const host = document.createElement('div');
  host.className = 'frontmatter-property__edit-icon-content';
  const root: Root = createRoot(host);

  let currentValue: string | null = null;
  let disposed = false;

  const paint = () => {
    if (disposed || currentValue === null || !PickerPanel) return;
    root.render(
      createElement(I18nProvider, {
        language: getCurrentAppLanguage(),
        children: createElement(PickerPanel, {
          value: currentValue,
          onSelect: options.onSelect,
        }),
      }),
    );
  };

  void ensureIconPickerPanel().then(() => {
    if (!disposed) paint();
  });

  return {
    host,
    render: (value) => {
      currentValue = value;
      paint();
    },
    unmount: () => {
      disposed = true;
      root.unmount();
    },
  };
}
