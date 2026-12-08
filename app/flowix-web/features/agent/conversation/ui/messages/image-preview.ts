import type { AppLanguage } from "@/lib/i18n";
import { showFullscreenImagePreview } from "@/lib/image-fullscreen-preview";

const attachedContainers = new WeakSet<HTMLElement>();
const sizedImageLoaders = new WeakMap<HTMLElement, (maxDimension: number) => Promise<string | null>>();
const previewSources = new WeakMap<HTMLElement, string>();

export function setAgentMessageImagePreviewSource(
  trigger: HTMLElement,
  source: string,
): void {
  previewSources.set(trigger, source);
}

export function setAgentMessageSizedImageLoader(
  image: HTMLElement,
  loader: (maxDimension: number) => Promise<string | null>,
): void {
  sizedImageLoaders.set(image, loader);
}

function findPreviewTrigger(target: EventTarget | null, container: HTMLElement): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const trigger = target.closest<HTMLElement>("[data-agent-image-preview]");
  return trigger && container.contains(trigger) ? trigger : null;
}

function getTriggerSource(trigger: HTMLElement): string {
  const explicitSource = previewSources.get(trigger);
  if (explicitSource) return explicitSource;
  return trigger instanceof HTMLImageElement
    ? trigger.currentSrc || trigger.src
    : "";
}

function getTriggerAlt(trigger: HTMLElement): string {
  return trigger instanceof HTMLImageElement
    ? trigger.alt
    : trigger.dataset.agentImageAlt ?? trigger.getAttribute("aria-label") ?? "Image";
}

function showImagePreview(trigger: HTMLElement, language: AppLanguage): void {
  showFullscreenImagePreview({
    source: getTriggerSource(trigger),
    alt: getTriggerAlt(trigger),
    sizedLoader: sizedImageLoaders.get(trigger),
  }, language);
}

/** Attach one delegated image-preview handler to a message Markdown container. */
export function attachAgentMessageImagePreview(
  container: HTMLElement,
  language: AppLanguage,
): (() => void) | undefined {
  if (attachedContainers.has(container)) return undefined;
  attachedContainers.add(container);

  const onClick = (event: MouseEvent) => {
    const trigger = findPreviewTrigger(event.target, container);
    if (!trigger) return;
    event.preventDefault();
    event.stopPropagation();
    showImagePreview(trigger, language);
  };
  const onMouseDown = (event: MouseEvent) => {
    if (!findPreviewTrigger(event.target, container)) return;
    // Avoid leaving a mouse-focused outline/selection on the thumbnail after
    // the preview closes. Keyboard focus remains available via tabindex.
    event.preventDefault();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    const trigger = findPreviewTrigger(event.target, container);
    if (!trigger) return;
    event.preventDefault();
    event.stopPropagation();
    showImagePreview(trigger, language);
  };

  container.addEventListener("mousedown", onMouseDown);
  container.addEventListener("click", onClick);
  container.addEventListener("keydown", onKeyDown);
  return () => {
    container.removeEventListener("mousedown", onMouseDown);
    container.removeEventListener("click", onClick);
    container.removeEventListener("keydown", onKeyDown);
    attachedContainers.delete(container);
  };
}
