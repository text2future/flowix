import { enableImagePreview, loadLocalImagePreview } from "./local-image-preview";
import type { AppLanguage } from "@/lib/i18n";
import type { GeneratedImageSource } from "@features/agent/conversation/ui/messages/generated-image-results";
import { attachAgentMessageImagePreview } from "@features/agent/conversation/ui/messages/image-preview";
import { registerMessageDisposer } from "@features/agent/conversation/ui/messages/message-lifecycle";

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
  for (const [index, source] of options.images.entries()) {
    const frame = document.createElement("div");
    frame.className = "agent-conversation__generated-image-frame";
    const image = document.createElement("img");
    image.className = "agent-conversation__generated-image";
    image.alt = `Generated image ${index + 1}`;
    if (source.kind === "file") {
      image.setAttribute("aria-busy", "true");
    } else {
      enableImagePreview(image);
    }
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
      loadLocalImagePreview(image, source.value, spacePath, showFailure);
    } else {
      image.src = source.value;
    }
  }

  const disposeImagePreview = attachAgentMessageImagePreview(strip, options.language);
  registerMessageDisposer(strip, () => {
    disposed = true;
    disposeImagePreview?.();
  });

  return strip.childElementCount > 0 ? strip : null;
}
