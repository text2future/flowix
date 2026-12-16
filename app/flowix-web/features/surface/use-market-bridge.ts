import { skillMarketContentOriginForUrl } from './skill-market-origin';
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { agent, product } from '@platform/tauri/client';
import { notebookPlugins } from '@platform/tauri/client/notebook-plugin';
import { getSelectedNotebookSnapshot, subscribeSelectedNotebook } from '@features/memo/public/selected-notebook-api';
import { NOTEBOOK_SKILLS_CHANGED_EVENT, notifyNotebookSkillsChanged } from '@features/agent/public/notebook-skills-api';
import { toast } from '@/lib/toast';
import { handleMarketInstall, isRecord } from './market-install-handler';
import { handlePluginMarketInstall } from './plugin-market-install-handler';
import { pluginMarketBundleVersion, type MarketUiView } from '@shared/lib/market-ui-url';

const TEMPLATES_CHANGED = 'flowix:notebook-templates-changed';
const PLUGINS_CHANGED = 'flowix:notebook-plugins-changed';
export function useMarketBridge({ iframeRef, origin: frameOrigin, currentUrl, reloadToken, language, view, onReady }: {
  iframeRef: RefObject<HTMLIFrameElement | null>;
  origin: string | null;
  currentUrl: string;
  reloadToken: number;
  language: string;
  view: MarketUiView;
  onReady: () => void;
}) {
  // Presentation updates must not reset the handshake for an existing document.
  const latest = useRef({ language, onReady });
  const refreshRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => { latest.current = { language, onReady }; }, [language, onReady]);
  useEffect(() => {
    const pluginMarket = view === 'plugins';
    const messageType = (name: string) => `flowix:${pluginMarket ? 'plugin-market' : 'skill-market'}:${name}`;
    const frame = iframeRef.current;
    const pluginVersion = pluginMarket ? pluginMarketBundleVersion(currentUrl) : undefined;
    const contentOrigin = skillMarketContentOriginForUrl(currentUrl, import.meta.env.DEV);
    if (!frameOrigin || !frame || !contentOrigin) return;
    const messageTargetOrigin = frameOrigin === 'null' ? '*' : frameOrigin;
    let ready = false;
    const sendTheme = () => {
      if (!ready) return;
      const target = frame.contentWindow;
      if (!target) return;
      const root = document.documentElement;
      const style = getComputedStyle(root);
      const colors: Record<string, string> = {};
      for (const token of ['background', 'document-bg', 'foreground', 'document-foreground', 'card', 'muted', 'muted-foreground', 'hover-bg', 'border', 'primary', 'primary-foreground', 'ring']) {
        const value = style.getPropertyValue(`--${token}`).trim();
        if (value) colors[token] = value;
      }
      // The plugin bundle reads the background token directly. Match the document canvas.
      if (pluginMarket && colors['document-bg']) colors.background = colors['document-bg'];
      target.postMessage({ type: messageType('language'), language: latest.current.language }, messageTargetOrigin);
      target.postMessage({
        type: messageType('theme'),
        colorScheme: style.colorScheme.includes('dark') ? 'dark' : 'light',
        colors,
      }, messageTargetOrigin);
    };
    let active = true;
    let generation = 0;
    let lastContext: Record<string, unknown> | null = null;
    const postContext = (context: Record<string, unknown>) => {
      lastContext = context;
      frame.contentWindow?.postMessage(context, messageTargetOrigin);
    };
    let contextNotebookKey: string | null = null;
    const appVersionPromise = Promise.resolve()
      .then(() => product.getInfo())
      .then(info => info.version)
      .catch(() => null);
    const sendMarketContext = async () => {
      if (!ready) return;
      const requestGeneration = ++generation;
      const notebook = getSelectedNotebookSnapshot();
      const available = Boolean(notebook?.path && !notebook.missing);
      // Connecting the market must not wait for filesystem scans or IPC.
      // Enrich the initial notebook context when those operations complete.
      const notebookKey = JSON.stringify([notebook?.id, notebook?.path, notebook?.missing]);
      if (contextNotebookKey !== notebookKey) {
        contextNotebookKey = notebookKey;
        postContext({
          type: messageType('context'), language: latest.current.language,
          appVersion: null, capabilities: { toast: true },
          notebookId: available ? notebook?.id ?? null : null,
          notebookAvailable: available, notebookName: notebook?.name ?? '',
          installedSkillIds: [], installedTemplateIds: [], installedPluginIds: [],
        });
      }
      const [appVersion, skills, templates, plugins] = await Promise.allSettled([
        appVersionPromise,
        !pluginMarket && available && notebook ? agent.readNotebookAgentSkills(notebook.path) : Promise.resolve([]),
        !pluginMarket && available && notebook ? agent.listInstalledNotebookTemplates(notebook.path) : Promise.resolve([]),
          pluginMarket && available && notebook ? notebookPlugins.listInstalled(notebook.path) : Promise.resolve([]),
      ]);
      const current = getSelectedNotebookSnapshot();
      if (!active || generation !== requestGeneration || current?.id !== notebook?.id || current?.path !== notebook?.path || current?.missing !== notebook?.missing) return;
      postContext({
        type: messageType('context'), language: latest.current.language,
        appVersion: appVersion.status === 'fulfilled' ? appVersion.value : null,
        capabilities: { toast: true },
        notebookId: available ? notebook?.id ?? null : null,
        notebookAvailable: available, notebookName: notebook?.name ?? '',
        installedSkillIds: skills?.status === 'fulfilled' ? skills.value.map(item => item.id) : [],
        installedTemplateIds: templates?.status === 'fulfilled' ? templates.value : [],
        installedPluginIds: plugins?.status === 'fulfilled' ? plugins.value : [],
      });
    };
    const handleMessage = (event: MessageEvent<unknown>) => {
      if (event.origin !== frameOrigin || event.source !== frame.contentWindow || !isRecord(event.data)) return;
      if (event.data.type === messageType('ready')) {
        if (ready) {
          sendTheme();
          if (lastContext) postContext({ ...lastContext, language: latest.current.language });
          return;
        }
        ready = true;
        sendTheme();
        latest.current.onReady();
        void sendMarketContext();
        return;
      }
      if (!ready) return;
      if (event.data.type === messageType('toast')) {
        const message = typeof event.data.message === 'string' ? event.data.message.trim() : '';
        if (!message || message.length > 1000) return;
        const tone = event.data.tone;
        toast.show(message, { tone: tone === 'success' || tone === 'error' || tone === 'warning' ? tone : 'info' });
        return;
      }
      if (pluginMarket) {
        void handlePluginMarketInstall(event.data, {
          isActive: () => active,
          getSelectedNotebook: getSelectedNotebookSnapshot,
          installPlugin: pluginVersion
            ? (path, id) => notebookPlugins.install(path, id, pluginVersion)
            : notebookPlugins.install,
          respond: message => frame.contentWindow?.postMessage(message, messageTargetOrigin),
          onInstalled: () => window.dispatchEvent(new Event(PLUGINS_CHANGED)),
        });
        return;
      }
      void handleMarketInstall(event.data, {
        contentOrigin,
        isActive: () => active,
        getSelectedNotebook: getSelectedNotebookSnapshot,
        respond: message => frame.contentWindow?.postMessage(message, messageTargetOrigin),
        installSkill: agent.installCodexProjectSkillZip,
        installTemplate: agent.installNotebookTemplateZip,
        onInstalled: (kind, notebook) => {
          if (kind === 'skill') notifyNotebookSkillsChanged({ notebookId: notebook.id, notebookPath: notebook.path });
          else window.dispatchEvent(new Event(TEMPLATES_CHANGED));
        },
      });
    };
    const refresh = () => { sendTheme(); void sendMarketContext(); };
    refreshRef.current = refresh;
    const observer = new MutationObserver(sendTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
    window.addEventListener('message', handleMessage);
    // A dev hot reload can recreate this bridge without reloading the market.
    // This public probe carries no notebook data; the response must still pass
    // the origin/source checks above before any context is sent.
    const probe = () => {
      if (!ready) frame.contentWindow?.postMessage({ type: messageType('probe') }, '*');
    };
    frame.addEventListener('load', probe);
    probe();
    window.addEventListener(NOTEBOOK_SKILLS_CHANGED_EVENT, refresh);
    window.addEventListener(TEMPLATES_CHANGED, refresh);
    window.addEventListener(PLUGINS_CHANGED, refresh);
    const unsubscribe = subscribeSelectedNotebook(refresh);
    void sendMarketContext();
    return () => {
      active = false;
      refreshRef.current = null;
      observer.disconnect();
      frame.removeEventListener('load', probe);
      window.removeEventListener('message', handleMessage);
      window.removeEventListener(NOTEBOOK_SKILLS_CHANGED_EVENT, refresh);
      window.removeEventListener(TEMPLATES_CHANGED, refresh);
      window.removeEventListener(PLUGINS_CHANGED, refresh);
      unsubscribe();
    };
  }, [iframeRef, currentUrl, frameOrigin, reloadToken, view]);

  useEffect(() => { refreshRef.current?.(); }, [language]);
}
