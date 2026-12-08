'use client';

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { CrossNotebookLinkConfirmHost } from "@features/editor/public/link-navigation-api";
import { StartupEntryScreen, StartupGate } from "./startup-screen";
import { useWorkspaceStartupStore, applyNativeStartupStatus, isWorkspaceInteractive } from "@/lib/store/workspace-startup-store";
import { ErrorBoundary } from "@shared/error-boundary";
import { toast, useToastHostRequested } from "@/lib/toast";
import { useAppPreferencesViewModel } from "@features/preferences/public/app-api";
import { useApplyFontSettings } from "@features/preferences/public/app-api";
import { ThemeProvider } from "@features/theme/public/theme-provider-api";
import { NativeEditMenuBridge } from "@features/shortcuts/public/native-edit-menu-api";
import { AppMenuBridge } from "@features/shortcuts/public/app-menu-api";
import { ShortcutsProvider } from "@/lib/shortcuts";
import { I18nProvider } from "@/lib/i18n";
import { TooltipProvider } from "@shared/ui/tooltip";
import "@features/shortcuts/actions";
import { boot, listenToUserConfigChanges, windows } from "@platform/tauri/client";
import { syncUserConfigChange } from "./user-config-sync";
import { useAgentWorkspaceWindowLifecycle } from "./use-agent-workspace-window-lifecycle";
import {
  invalidateDshModelConfigs,
  refreshAgentRuntime as requestAgentRuntimeRefresh,
  subscribeAgentPersistenceError,
} from "@features/agent/public/app-api";
import { createLogger } from "@/lib/logger";
import { createErrorReport, reportUncaughtError } from "@/lib/global-error";
import { GlobalErrorToaster } from "./global-error-toaster";
import { ActionableNoticeHost } from "@features/notifications/public/notice-api";
import { translate, type AppLanguage } from "@/lib/i18n";
// Dev-only open benchmark: writing `public/__open-bench.json` drives real
// document opens and reports click → first-frame timings. Compile-time guard
// plus a dynamic import, so a production build drops both the call and the
// module instead of adding it to the startup graph.
if (import.meta.env.DEV) {
  void import("./open-bench").then((module) => module.installOpenBench());
}

// Keep memo notification hosts out of the startup graph.
const DocumentSaveNotifications = lazy(() => import('@features/document/public/app-api')
  .then(module => ({ default: module.DocumentSaveNotifications })));

// 提示宿主同样不进启动图: 首屏几乎不会弹 toast, 而 sonner 本身 ~34KB。
// 只有 lib/toast 收到第一条提示时才请求挂载 (见 useToastHostRequested)。
const ToastHost = lazy(() => import('./toast-host').then(module => ({ default: module.ToastHost })));

const logger = createLogger("app");

/**
 * React 渲染错误已经由 ErrorBoundary 展示 fallback UI，这里只补上“留痕”：
 * 进入全局错误缓冲，让崩溃可被诊断，但不额外弹 toast。
 */
function handleRenderError(error: Error): void {
  reportUncaughtError(createErrorReport("boundary", error, "react-boundary"), { notify: false });
}

/**
 * 设置窗渲染崩溃时的兜底: 崩溃会连带卸载 PreferencesReadySignal, 静态 loading
 * 会一直盖在错误 UI 上面。这里先把它摘掉, 再照常留痕。
 */
function handlePreferencesRenderError(error: Error): void {
  removeAppLoading();
  handleRenderError(error);
}

function removeAppLoading() {
  document.getElementById("app-loading")?.remove();
}

const MainWindow = lazy(() =>
  import("./main-window/main-window")
    .then((module) => ({ default: module.MainWindow }))
    .catch((error) => {
      // A packaged Tauri WebView can fail to resolve a lazy chunk while the
      // root document itself has already loaded. Do not leave the static
      // startup spinner covering the error boundary forever in that case.
      removeAppLoading();
      throw error;
    })
);

const PreferencesView = lazy(() =>
  import("@features/preferences")
    .then((module) => ({ default: module.PreferencesView }))
    .catch((error) => {
      // chunk 缺失时窗口已经显示了, 摘掉静态 loading 才能看到 ErrorBoundary 的错误 UI。
      removeAppLoading();
      throw error;
    })
);

const MainWindowEffects = lazy(() =>
  import("./main-window-effects").then((module) => ({ default: module.MainWindowEffects }))
);

const AgentWindowEffects = lazy(() =>
  import("./agent-window-effects").then((module) => ({ default: module.AgentWindowEffects }))
);

function isTauriRuntime(): boolean {
  return typeof window !== 'undefined'
    && ('__TAURI_INTERNALS__' in window || '__TAURI__' in window);
}

function AgentWorkspaceLifecycle({ deferUntilStage3 = false }: { deferUntilStage3?: boolean }) {
  useAgentWorkspaceWindowLifecycle({ deferUntilStage3 });
  return null;
}

function MainWindowShortcuts({ children, overrides }: React.ComponentProps<typeof ShortcutsProvider>) {
  const interactive = useWorkspaceStartupStore(isWorkspaceInteractive);
  return (
    <ShortcutsProvider overrides={overrides} enabled={interactive}>
      {/* 菜单同步不等 interactive: 菜单栏在首屏就该是本地化且可点的。 */}
      <AppMenuBridge />
      {interactive && <NativeEditMenuBridge />}
      {children}
    </ShortcutsProvider>
  );
}

function AppToaster({ language }: { language: AppLanguage }) {
  // 走公开的 window 事件契约，而不是订阅 agent-data-store：
  // 根组件只需要"缓存写失败"这一个信号，不该为它把整个 store 拖进启动图。
  const [persistenceError, setPersistenceError] = useState<string | null>(null);
  const lastPersistenceError = useRef<string | null>(null);
  const toastHostRequested = useToastHostRequested();

  useEffect(() => subscribeAgentPersistenceError(setPersistenceError), []);

  useEffect(() => {
    if (!persistenceError) {
      lastPersistenceError.current = null;
      return;
    }
    if (lastPersistenceError.current === persistenceError) return;
    lastPersistenceError.current = persistenceError;
    toast.error(translate(language, "preferences.agents.cacheWriteFailed"));
  }, [language, persistenceError]);

  return (
    <>
    {toastHostRequested && (
      <Suspense fallback={null}>
        <ToastHost className="flowix-toaster" />
      </Suspense>
    )}
    <Suspense fallback={null}><DocumentSaveNotifications /></Suspense>
    <ActionableNoticeHost />
    <CrossNotebookLinkConfirmHost />
    </>
  );
}

function PreferencesReadySignal() {
	useEffect(() => {
		// 窗口在点击瞬间就显示了 (Rust 侧立即 show), 静态 loading 由 index.html
		// 自带、无需等 JS; 直到设置界面这一帧画完才摘掉, 窗口里始终有内容可看。
		removeAppLoading();
	}, []);

	return null;
}

function MainWindowReadySignal() {
  useEffect(() => {
    removeAppLoading();
    void windows.showMain().catch((error) => {
      logger.error("show main window failed", { error });
    });
  }, []);

  return null;
}

function useUnexpectedControlInputGuard() {
  useEffect(() => {
    const controlCharacters = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
    const handleBeforeInput = (event: Event) => {
      const inputEvent = event as InputEvent;
      if (inputEvent.isComposing) return;
      if (
        inputEvent.inputType !== "insertText" &&
        inputEvent.inputType !== "insertReplacementText"
      ) return;

      const data = inputEvent.data;
      if (!data || !controlCharacters.test(data)) return;

      // macOS WebKit can turn ArrowRight into an insertText event containing
      // U+001D. Block accidental ASCII control text across native fields and
      // contenteditable surfaces while leaving IME composition untouched.
      inputEvent.preventDefault();
    };

    document.addEventListener("beforeinput", handleBeforeInput, true);
    return () => document.removeEventListener("beforeinput", handleBeforeInput, true);
  }, []);
}

/**
 * 把一次性启动任务推到首帧之后的空闲时段。
 *
 * 偏好设置窗挂载时就会启动 agent 工作区快照加载 + Pi 偏好初始化, 这两步会和
 * 设置界面自己的首帧抢 CPU 和 IPC。设置界面先画出来, 快照随后补上即可。
 */
function useIdleMount(deferUntilIdle: boolean): boolean {
	const [mounted, setMounted] = useState(!deferUntilIdle);

	useEffect(() => {
		if (!deferUntilIdle || mounted) return;
		const mount = () => setMounted(true);
		if (typeof window.requestIdleCallback === 'function') {
			const handle = window.requestIdleCallback(mount, { timeout: 1500 });
			return () => window.cancelIdleCallback(handle);
		}
		const handle = window.setTimeout(mount, 400);
		return () => window.clearTimeout(handle);
	}, [deferUntilIdle, mounted]);

	return mounted;
}

function App() {
  useUnexpectedControlInputGuard();
  const [hash, setHash] = useState(() => window.location.hash);
  const isPreferencesWindow = hash.startsWith("#preferences");
  const {
    language,
    format,
    shortcutOverrides,
    loadInitial,
    flushPending,
  } = useAppPreferencesViewModel({ propertyPresets: !isPreferencesWindow });
  useApplyFontSettings(format);
  // 设置窗把 agent 工作区初始化让到首帧之后; 主窗口保持原时序 (Stage 3 调度)。
  const agentLifecycleMounted = useIdleMount(isPreferencesWindow);


  useEffect(() => {
    const setNativeReady = () => useWorkspaceStartupStore.setState((state) => (
      state.nativePhase === 'ready'
        && state.nativeStage === 'workspacePreparation'
        && state.nativeStep === 'ready'
        && state.nativeError === null
        && state.nativeProgress === null
        ? state
        : { ...state, nativePhase: 'ready', nativeStage: 'workspacePreparation', nativeStep: 'ready', nativeError: null, nativeProgress: null }
    ));
    if (hash.startsWith("#preferences") || !isTauriRuntime()) {
      setNativeReady();
      return;
    }
    let active = true;
    const refresh = async () => {
      try {
        let status = await boot.getStartupStatus();
        while (active) {
          applyNativeStartupStatus(status);
          if (status.phase === 'ready' || status.phase === 'failed') break;
          status = await boot.waitForStartupStatusChange(status);
        }
      } catch {
        if (active) setNativeReady();
      }
    };
    void refresh();
    return () => {
      active = false;
    };
  }, [hash]);

  useEffect(() => {
    const root = document.documentElement;
    const handleFocus = () => { root.dataset.windowFocused = "true"; };
    const handleBlur = () => { root.dataset.windowFocused = "false"; };
    root.dataset.windowFocused = String(document.hasFocus());
    window.addEventListener("focus", handleFocus);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("blur", handleBlur);
      delete root.dataset.windowFocused;
    };
  }, []);

  useEffect(() => {
    if (isPreferencesWindow || !isTauriRuntime()) return;
    // The catalog is small and public. Warm it after the window mounts so a
    // later purchase click can render from local storage without waiting for
    // the Cloud request.
    void import('@features/cloud-billing/public/product-catalog')
      .then(({ warmBillingProductCatalog }) => warmBillingProductCatalog())
      .catch(() => undefined);
  }, [isPreferencesWindow]);

  useEffect(() => {
    // The static loading screen is only a first-paint fallback. It must not
    // depend on a lazy route resolving: if a packaged chunk is unavailable,
    // ErrorBoundary should be visible instead of an endless spinner.
    //
    // 偏好设置窗例外: 它在首帧渲染完成前是隐藏的, 静态 loading 由
    // PreferencesReadySignal 移除 —— 提前摘掉只会让兜底显示时露出一块空白。
    if (isPreferencesWindow) return;
    removeAppLoading();
    void windows.showMain().catch((error) => {
      logger.error("show main window failed during app bootstrap", { error });
    });
  }, [isPreferencesWindow]);

  useEffect(() => {
    loadInitial();
    return () => {
      void flushPending();
    };
  }, [loadInitial, flushPending]);

  useEffect(() => {
    return listenToUserConfigChanges((kind) => {
      if (kind === "dsh_config") invalidateDshModelConfigs();
      syncUserConfigChange(kind, {
        reloadPreferences: loadInitial,
        // 公开入口只暴露命令，store 由它内部动态加载，根组件不持有 agent 状态。
        refreshAgentRuntime: () => requestAgentRuntimeRefresh({ force: true }),
      });
    });
  }, [loadInitial]);

  useEffect(() => {
    const handleHashChange = () => setHash(window.location.hash);
    window.addEventListener("hashchange", handleHashChange);

    return () => {
      window.removeEventListener("hashchange", handleHashChange);
    };
  }, []);

  const returnToMain = async () => {
    const [navigation, browserColumn, mainWindow] = await Promise.all([
      import("@features/workspace/public/note-navigation-api"),
      import("@features/workspace/public/browser-column-api"),
      import("@features/workspace/public/main-window-api"),
    ]);
    mainWindow.closeAgentTarget();
    const [, browserCleared] = await Promise.all([
      navigation.clearWorkspaceDocument(),
      browserColumn.clearBrowserColumnSession(),
    ]);
    if (!browserCleared) throw new Error("Browser column could not be cleared");
    if (window.location.hash) window.location.hash = "";
    else setHash("");
  };

  if (isPreferencesWindow) {
    const tab = hash.split("/")[1] || undefined;
    return (
      <ErrorBoundary language={language} onError={handlePreferencesRenderError}>
        <I18nProvider language={language}>
          {agentLifecycleMounted && <AgentWorkspaceLifecycle />}
          <AppToaster language={language} />
          <GlobalErrorToaster />
          <ThemeProvider>
            <TooltipProvider>
              <ShortcutsProvider overrides={shortcutOverrides}>
              <NativeEditMenuBridge />
              <Suspense fallback={null}>
                <PreferencesView initialTab={tab} />
                <PreferencesReadySignal />
              </Suspense>
              </ShortcutsProvider>
            </TooltipProvider>
          </ThemeProvider>
        </I18nProvider>
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary language={language} resetKeys={[hash]} onError={handleRenderError} onReturnHome={returnToMain}>
      <I18nProvider language={language}>
        <ThemeProvider>
          <StartupGate>
            <AgentWorkspaceLifecycle deferUntilStage3 />
            <AppToaster language={language} />
            <GlobalErrorToaster />
            <Suspense fallback={null}>
              <AgentWindowEffects />
            </Suspense>
            <Suspense fallback={null}>
              <MainWindowEffects />
            </Suspense>
            <TooltipProvider>
              <MainWindowShortcuts overrides={shortcutOverrides}>
                <Suspense fallback={<StartupEntryScreen />}>
                  <MainWindow />
                  <MainWindowReadySignal />
                </Suspense>
              </MainWindowShortcuts>
            </TooltipProvider>
          </StartupGate>
        </ThemeProvider>
      </I18nProvider>
    </ErrorBoundary>
  );
}

export default App;
