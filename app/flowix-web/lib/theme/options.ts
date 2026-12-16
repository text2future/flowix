import type { ThemeId } from './types';
import type { I18nKey } from '@/lib/i18n';

/** 设置面板预览卡片用的色板 — 与 CSS vars 解耦, 这里只是元数据, 不参与运行。 */
export interface ThemeOption {
  id: ThemeId;
  labelKey: I18nKey;
  preview: {
    background: string;
    surface: string;
    primary: string;
    accent: string;
  };
}

/**
 * 主题设置面板展示元数据。
 * 与 css/theme/*.css 的实际色板保持视觉一致, 但解耦 — 卡片用最代表性的 3-4 色呈现,
 * 不需要暴露完整 token 集。
 *
 * label / description 用 i18n key ── 渲染时调用方通过 translate(language, key) 取值。
 */
export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: 'system',
    labelKey: 'theme.system.label',
    preview: { background: '#ffffff', surface: '#0e1014', primary: '#e4bf46', accent: '#5262dc' },
  },
  {
    id: 'whale-blue',
    labelKey: 'theme.whaleBlue.label',
    preview: { background: '#f8f8f8', surface: '#e1e4e9', primary: '#5262DC', accent: '#dee0e4' },
  },
  {
    id: 'dark',
    labelKey: 'theme.dark.label',
    preview: { background: '#0a0c10', surface: '#12141a', primary: '#e4bf46', accent: '#21252c' },
  },
  {
    id: 'mist',
    labelKey: 'theme.mist.label',
    preview: { background: '#0a0c10', surface: '#12141a', primary: '#e4bf46', accent: '#21252c' },
  },
  {
    id: 'light',
    labelKey: 'theme.light.label',
    preview: { background: '#f4f3ed', surface: '#f8f7f4', primary: '#55524d', accent: '#eeece6' },
  },
  {
    id: 'everforest',
    labelKey: 'theme.everforest.label',
    preview: { background: '#ebe4d1', surface: '#e5e1d2', primary: '#9eaf52', accent: '#d9d5be' },
  },
  {
    id: 'ayu-mirage',
    labelKey: 'theme.ayuMirage.label',
    preview: { background: '#1a1f2b', surface: '#222833', primary: '#ffcc66', accent: '#2d3543' },
  },
  {
    id: 'rose-pine-dawn',
    labelKey: 'theme.rosePineDawn.label',
    preview: { background: '#f3ede6', surface: '#f8f3ec', primary: '#d7827e', accent: '#ebe2da' },
  },
  {
    id: 'ember',
    labelKey: 'theme.ember.label',
    preview: { background: '#f3eee7', surface: '#f7f5f1', primary: '#cf432c', accent: '#e6ded1' },
  },
  {
    id: 'ulysses',
    labelKey: 'theme.ulysses.label',
    preview: { background: '#f8f8f8', surface: '#f0f0f0', primary: '#1170dc', accent: '#e7eff8' },
  },
  {
    id: 'tokyo',
    labelKey: 'theme.tokyo.label',
    preview: { background: '#dfe0e6', surface: '#d0d2d8', primary: '#2959aa', accent: '#d5d7dc' },
  },
];
