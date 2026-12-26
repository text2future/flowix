import { files } from "@platform/tauri/client";
import { setAgentMessageSizedImageLoader } from "./image-preview";
import { registerMessageDisposer } from "./message-lifecycle";

export function enableImagePreview(image: HTMLImageElement): void {
  image.removeAttribute("aria-busy");
  image.dataset.agentImagePreview = "";
  image.tabIndex = 0;
  image.setAttribute("role", "button");
  image.setAttribute("aria-haspopup", "dialog");
}

export function loadLocalImagePreview(
  image: HTMLImageElement,
  path: string,
  spacePath: string | null | undefined,
  onFailure: () => void,
): void {
  const load = (size: number) => {
    const readGenerated = () => files.readCodexGeneratedImagePreview(path, size);
    if (!spacePath) return readGenerated();
    const scoped = /\.avif$/i.test(path)
      ? files.readImagePreview(path, spacePath, size, true)
      : files.readImagePreview(path, spacePath, size);
    return scoped.then((preview) => preview ?? readGenerated());
  };

  let disposed = false;
  let observer: IntersectionObserver | undefined;
  registerMessageDisposer(image, () => {
    disposed = true;
    observer?.disconnect();
  });
  const request = async () => {
    const size = Math.min(480, Math.ceil(120 * (window.devicePixelRatio || 1)));
    let preview: string | null;
    try {
      preview = await load(size);
    } catch {
      preview = null;
    }
    if (disposed) return;
    if (!preview) return onFailure();
    image.addEventListener("load", () => {
      if (disposed) return;
      // AVIF already contains the original. Reuse it for fullscreen preview.
      if (!preview.startsWith("data:image/avif;")) setAgentMessageSizedImageLoader(image, load);
      enableImagePreview(image);
    }, { once: true });
    image.src = preview;
  };
  if (typeof IntersectionObserver === "undefined") {
    void request();
    return;
  }
  observer = new IntersectionObserver((entries) => {
    if (disposed || !observer || !entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    observer = undefined;
    void request();
  }, { rootMargin: "200px" });
  observer.observe(image);
}
