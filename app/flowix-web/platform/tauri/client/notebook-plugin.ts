import { invoke } from '@tauri-apps/api/core';

/** Plugin-only desktop IPC stays out of the application startup client. */
export const pluginMarketUi = {
  ensure: (language: 'zh-CN' | 'en-US') =>
    invoke<{ entryPath: string; cached: boolean; apiBaseUrl: string }>('ensure_plugin_market_ui', { language }),
};

export const notebookPlugins = {
  install: (cwd: string, pluginId: string, bundleVersion?: string) =>
    invoke<{ path: string; pluginId: string }>('notebook_plugin_install', { cwd, pluginId, bundleVersion }),
  listInstalled: (cwd: string) =>
    invoke<string[]>('notebook_plugin_list_installed', { cwd }),
  isInstalled: (cwd: string, pluginId: string) =>
    invoke<boolean>('notebook_plugin_is_installed', { cwd, pluginId }),
};
