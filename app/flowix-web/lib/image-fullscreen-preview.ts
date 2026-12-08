import type { AppLanguage } from "@/lib/i18n";

/**
 * 全屏图片预览（共享组件）。
 *
 * 由 Agent 会话消息的图片预览抽象而来，供 Agent 消息与编辑器图片
 * （双击全屏）共用。样式在 styles/image-fullscreen-preview.css，
 * 类名统一 `image-fullscreen-preview*`。
 */

export interface FullscreenImagePreviewTrigger {
  /** 已就绪的展示源（URL 或 data URL）。与 sizedLoader 同时给出时作为回退源。 */
  source?: string;
  /** 图片替代文本，用于预览大图的 alt。 */
  alt?: string;
  /**
   * 按视口尺寸请求更高分辨率图的加载器；失败或返回 null 时回退到 source。
   * Agent 消息的缩略图用同一加载器请求大图，编辑器图片可不传。
   */
  sizedLoader?: (maxDimension: number) => Promise<string | null>;
}

interface FullscreenImagePreviewLabels {
  preview: string;
  close: string;
  loading: string;
}

function previewLabels(language: AppLanguage): FullscreenImagePreviewLabels {
  return language === "zh-CN"
    ? { preview: "图片预览", close: "关闭图片预览", loading: "图片加载中…" }
    : { preview: "Image preview", close: "Close image preview", loading: "Loading image…" };
}

/** 打开一个全屏图片预览对话框（Esc / 点击遮罩 / 关闭按钮均可关闭）。 */
export function showFullscreenImagePreview(
  trigger: FullscreenImagePreviewTrigger,
  language: AppLanguage,
): void {
  const labels = previewLabels(language);

  const dialog = document.createElement("dialog");
  dialog.className = "image-fullscreen-preview";
  dialog.setAttribute("aria-label", labels.preview);

  const close = document.createElement("button");
  close.type = "button";
  close.className = "image-fullscreen-preview__close";
  close.setAttribute("aria-label", labels.close);
  close.textContent = "×";
  close.addEventListener("click", () => dialog.close());

  const preview = document.createElement("img");
  preview.className = "image-fullscreen-preview__image";
  preview.alt = trigger.alt || labels.preview;
  preview.decoding = "async";
  preview.draggable = false;

  const loading = document.createElement("div");
  loading.className = "image-fullscreen-preview__loading";
  loading.setAttribute("role", "status");
  loading.setAttribute("aria-live", "polite");
  const spinner = document.createElement("span");
  spinner.className = "image-fullscreen-preview__spinner flowix-spin";
  spinner.setAttribute("aria-hidden", "true");
  const loadingText = document.createElement("span");
  loadingText.textContent = labels.loading;
  loading.append(spinner, loadingText);

  const loadSizedImage = trigger.sizedLoader;
  const initialSource = trigger.source || "";
  let fallbackAttempted = false;
  const hideLoading = () => {
    loading.hidden = true;
  };
  preview.addEventListener("load", () => {
    preview.hidden = false;
    hideLoading();
  });
  preview.addEventListener("error", () => {
    if (initialSource && !fallbackAttempted && preview.src !== initialSource) {
      fallbackAttempted = true;
      preview.src = initialSource;
      return;
    }
    preview.hidden = true;
    hideLoading();
  });
  preview.hidden = true;

  dialog.append(close, preview, loading);
  dialog.addEventListener("click", (event) => {
    // 蒙层与图片本身都可关闭。部分截图 PNG 带透明边距（四边各 ~58px 常见），
    // <img> 盒子比可见内容大：紧邻图片的"蒙层"点击实际落在 <img> 上，只判
    // target === dialog 会留下贴近图片的关闭死区。图片无其它交互，点图即关。
    if (event.target === dialog || event.target === preview) dialog.close();
  });
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  document.body.append(dialog);
  dialog.showModal();
  close.focus();

  const startImageLoad = () => {
    if (!dialog.open || !dialog.isConnected) return;

    if (!loadSizedImage) {
      if (initialSource) preview.src = initialSource;
      else hideLoading();
      return;
    }

    const maxDimension = Math.min(
      4096,
      Math.ceil(
        Math.max(
          Math.min(window.innerWidth * 0.94, 1600),
          window.innerHeight - 72,
        ) * window.devicePixelRatio,
      ),
    );
    void loadSizedImage(maxDimension).then((sizedSource) => {
      if (!dialog.open || !dialog.isConnected) return;
      const source = sizedSource || initialSource;
      if (source) preview.src = source;
      else hideLoading();
    }).catch(() => {
      // Fall back to the already-loaded thumbnail if the larger preview fails.
      if (!dialog.open || !dialog.isConnected) return;
      if (initialSource) preview.src = initialSource;
      else hideLoading();
    });
  };

  // Let the modal's loading state paint before assigning a potentially large
  // data URL or invoking the preview decoder.
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(startImageLoad);
  });
}
