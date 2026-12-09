import { isRecord } from './market-install-handler';

interface SelectedNotebook {
  id: string;
  path: string;
  name: string;
  missing?: boolean;
}

export interface PluginMarketInstallPorts {
  isActive(): boolean;
  getSelectedNotebook(): SelectedNotebook | null;
  installPlugin(notebookPath: string, pluginId: string): Promise<unknown>;
  respond(message: Record<string, unknown>): void;
  onInstalled(notebook: SelectedNotebook): void;
}

const validPluginId = (id: string) => id.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(id);

/** Dispatch a plugin ID to the native installer after checking the active notebook context. */
export async function handlePluginMarketInstall(data: unknown, ports: PluginMarketInstallPorts): Promise<void> {
  if (!isRecord(data) || data.type !== 'flowix:plugin-market:install') return;
  const requestId = typeof data.requestId === 'string' && data.requestId.length <= 128 ? data.requestId : '';
  if (!requestId) return;
  const notebookId = typeof data.notebookId === 'string' ? data.notebookId : '';
  const plugin = isRecord(data.plugin) ? data.plugin : null;
  const pluginId = typeof plugin?.id === 'string' ? plugin.id : '';
  const respond = (result: Record<string, unknown>) => {
    if (ports.isActive()) ports.respond({
      type: 'flowix:plugin-market:install-result', requestId, notebookId, ...result,
    });
  };
  if (!notebookId) { respond({ success: false, code: 'no_notebook' }); return; }
  if (!validPluginId(pluginId)) { respond({ success: false, code: 'invalid_package' }); return; }
  const notebook = ports.getSelectedNotebook();
  if (!notebook?.path || notebook.missing || notebook.id !== notebookId) {
    respond({ success: false, code: 'notebook_changed' }); return;
  }
  if (!ports.isActive()) return;
  try {
    await ports.installPlugin(notebook.path, pluginId);
  } catch (error) {
    const code = isRecord(error) && typeof error.code === 'string' ? error.code : 'installation_failed';
    respond({ success: false, code });
    return;
  }
  respond({ success: true, notebookName: notebook.name });
  try { ports.onInstalled(notebook); }
  catch (error) { console.error('Failed to refresh plugin installation state:', error); }
}
