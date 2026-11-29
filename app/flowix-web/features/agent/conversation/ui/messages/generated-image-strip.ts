import { files } from "@platform/tauri/client";
import type { AppLanguage } from "@/lib/i18n";
import type { GeneratedImageSource } from "@features/agent/conversation/ui/messages/generated-image-results";
import {
  attachAgentMessageImagePreview,
  setAgentMessageSizedImageLoader,
} from "@features/agent/conversation/ui/messages/image-preview";
import { registerMessageDisposer } from "@features/agent/conversation/ui/messages/message-lifecycle";

const thumbnailLoaders = new WeakMap<HTMLImageElement, () => void>();

export function createGeneratedImageStrip(options: {
  id: string;
  images: GeneratedImageSource[];
  language: AppLanguage;
  getImageSpacePath?: (filePath: string) => string | null;
}): HTMLElement | null {
  if (options.images.length === 0) return null;

  let disposed = false;
  const strip = document.createElement("div");
  strip.className = "agent-conversation__generated-image-strip";
  strip.dataset.generatedImageStripId = options.id;
  strip.setAttribute("role", "group");
  strip.setAttribute("aria-label", "Generated images");
  const previewObserver = typeof IntersectionObserver === "undefined"
    ? null
    : new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          previewObserver?.unobserve(entry.target);
          thumbnailLoaders.get(entry.target as HTMLImageElement)?.();
        }
      }, { rootMargin: "200px" });
  const thumbnailMaxDimension = Math.min(
    480,
    Math.ceil(120 * (window.devicePixelRatio || 1)),
  );

  for (const [index, source] of options.images.entries()) {
    const frame = document.createElement("div");
    frame.className = "agent-conversation__generated-image-frame";
    const image = document.createElement("img");
    image.className = "agent-conversation__generated-image";
    image.alt = `Generated image ${index + 1}`;
    image.dataset.agentImagePreview = "";
    image.tabIndex = 0;
    image.setAttribute("role", "button");
    image.setAttribute("aria-haspopup", "dialog");
    image.setAttribute(
      "aria-label",
      options.language === "zh-CN" ? `预览生成图片 ${index + 1}` : `Preview generated image ${index + 1}`,
    );
    image.width = 120;
    image.height = 120;
    image.loading = "lazy";
    image.decoding = "async";
    image.referrerPolicy = "no-referrer";
    image.draggable = false;
    const showFailure = () => {
      if (disposed) return;
      previewObserver?.unobserve(image);
      frame.dataset.imageState = "error";
      frame.setAttribute("role", "img");
      const label = options.language === "zh-CN" ? "图片加载失败" : "Image unavailable";
      frame.setAttribute("aria-label", label);
      frame.textContent = label;
    };
    image.addEventListener("error", showFailure, { once: true });
    frame.append(image);
    strip.append(frame);

    if (source.kind === "file") {
      const spacePath = options.getImageSpacePath?.(source.value);
      const loadPreview = (maxDimension: number) =>
        spacePath
          ? files.readImagePreview(source.value, spacePath, maxDimension).then((preview) =>
              preview ?? files.readCodexGeneratedImagePreview(source.value, maxDimension),
            )
          : files.readCodexGeneratedImagePreview(source.value, maxDimension);
      setAgentMessageSizedImageLoader(image, loadPreview);

      let previewRequested = false;
      const requestThumbnail = () => {
        if (disposed || previewRequested) return;
        previewRequested = true;
        void loadPreview(thumbnailMaxDimension).then((preview) => {
          if (disposed) return;
          if (preview && frame.contains(image)) image.src = preview;
          else showFailure();
        }).catch(showFailure);
      };
      thumbnailLoaders.set(image, requestThumbnail);
      if (previewObserver) previewObserver.observe(image);
      else requestThumbnail();
    } else {
      image.src = source.value;
    }
  }

  const disposeImagePreview = attachAgentMessageImagePreview(strip, options.language);
  registerMessageDisposer(strip, () => {
    disposed = true;
    disposeImagePreview?.();
    previewObserver?.disconnect();
  });

  return strip.childElementCount > 0 ? strip : null;
}
