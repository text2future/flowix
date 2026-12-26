import { afterEach, expect, it, vi } from "vitest";
import { createAgentConversationMessageElement } from "./message-item-renderer";
import { disposeAgentConversationMessageTree } from "./message-lifecycle";

const mocks = vi.hoisted(() => ({
  readImagePreview: vi.fn(),
  readCodexGeneratedImagePreview: vi.fn(),
  show: vi.fn(),
}));
vi.mock("@platform/tauri/client", () => ({ files: mocks }));
vi.mock("@/lib/image-fullscreen-preview", () => ({ showFullscreenImagePreview: mocks.show }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

function render(content: string, root: string | null = null, isStreaming = false) {
  return createAgentConversationMessageElement({
    message: { role: "assistant", id: "preview", timestamp: new Date().toISOString(), content },
    language: "zh-CN",
    getImageSpacePath: () => root,
    getReasoningCollapsed: () => false,
    setReasoningCollapsed: vi.fn(),
    getDisplayExpanded: () => false,
    setDisplayExpanded: vi.fn(),
    isStreaming,
  })!.element;
}

it.each([
  ["/project/100%.png", "/project/100%.png"],
  ["/project/icon.png?v=2#preview", "/project/icon.png"],
  ["/project/icon.png#preview", "/project/icon.png"],
  ["/project/a%23b%3Fc%25.png", "/project/a#b?c%.png"],
  ["file:///project/100%25.ICO?v=2", "/project/100%.ICO"],
  ["/project/docs/images/app-icon.png", "/project/docs/images/app-icon.png"],
  ["file:///project/图%20标.png", "/project/图 标.png"],
  ["file:///C:/project/icon.png", "C:/project/icon.png"],
  ["C:\\project\\icon.png", "C:\\project\\icon.png"],
])("loads scoped thumbnails and larger previews for %s", async (href, path) => {
  vi.stubGlobal("IntersectionObserver", undefined);
  mocks.readImagePreview.mockResolvedValue("data:image/png;base64,AAAA");
  const root = path.startsWith("C:") ? "C:/project" : "/project";
  const item = render(`![新版图标](${href})`, root);
  const image = item.querySelector("img")!;
  expect(image.hasAttribute("src")).toBe(false);
  await vi.waitFor(() => expect(image.src).toBe("data:image/png;base64,AAAA"));
  expect(mocks.readImagePreview).toHaveBeenCalledWith(path, root, 120);
  image.click();
  expect(mocks.show).not.toHaveBeenCalled();
  image.dispatchEvent(new Event("load"));
  expect(image.tabIndex).toBe(0);
  expect(image.hasAttribute("aria-busy")).toBe(false);
  image.click();
  await mocks.show.mock.calls[0][0].sizedLoader(1600);
  expect(mocks.readImagePreview).toHaveBeenLastCalledWith(path, root, 1600);
  expect(mocks.readCodexGeneratedImagePreview).not.toHaveBeenCalled();
  disposeAgentConversationMessageTree(item);
});

it("uses only the restricted generated-image reader outside workspace roots", async () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  mocks.readCodexGeneratedImagePreview.mockResolvedValue(null);
  const item = render("![图标](/outside/icon.png)");
  await vi.waitFor(() => expect(item.textContent).toContain("图片加载失败 (图标)"));
  expect(item.querySelector("img")).toBeNull();
  expect(mocks.readImagePreview).not.toHaveBeenCalled();
});

it("does not request an unstable streaming tail or unsupported local URLs", () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  const tail = render("![icon](/project/icon.png)", "/project", true);
  const image = tail.querySelector("img")!;
  expect(image.getAttribute("aria-busy")).toBe("true");
  expect(image.hasAttribute("tabindex")).toBe(false);
  image.click();
  image.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(mocks.show).not.toHaveBeenCalled();
  const item = render("![a](file://host/a.png) ![b](/project/a.txt) ![c](/project/%00.png)");
  expect(item.querySelector("img")).toBeNull();
  expect(mocks.readImagePreview).not.toHaveBeenCalled();
  expect(mocks.readCodexGeneratedImagePreview).not.toHaveBeenCalled();
});

it("loads only visible images and cancels pending observations on disposal", async () => {
  const callbacks: Array<() => void> = [];
  const disconnect = vi.fn();
  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) {
      callbacks.push(() => callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver));
    }
    observe() {}
    disconnect = disconnect;
  });
  mocks.readImagePreview.mockResolvedValue("data:image/png;base64,AAAA");
  const item = render("![a](/project/a.png) ![b](/project/b.png)", "/project");
  expect(mocks.readImagePreview).not.toHaveBeenCalled();
  callbacks[0]();
  await vi.waitFor(() => expect(item.querySelector("img")?.src).toContain("data:image/png"));
  disposeAgentConversationMessageTree(item);
  callbacks[1]();
  expect(disconnect).toHaveBeenCalledTimes(2);
  expect(mocks.readImagePreview).toHaveBeenCalledTimes(1);
});

it("reuses the WebView-decoded AVIF in fullscreen without a second read", async () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  const source = "data:image/avif;base64,AAAA";
  mocks.readImagePreview.mockResolvedValue(source);
  const item = render("![icon](/project/icon.avif)", "/project");
  const image = item.querySelector("img")!;
  await vi.waitFor(() => expect(image.src).toBe(source));
  image.dispatchEvent(new Event("load"));
  image.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(mocks.show.mock.calls[0][0]).toMatchObject({ source, sizedLoader: undefined });
  expect(mocks.readImagePreview).toHaveBeenCalledTimes(1);
  expect(mocks.readImagePreview).toHaveBeenCalledWith("/project/icon.avif", "/project", 120, true);
  disposeAgentConversationMessageTree(item);
});

it("replaces an undecodable local image with a non-interactive failure label", async () => {
  vi.stubGlobal("IntersectionObserver", undefined);
  mocks.readImagePreview.mockResolvedValue("data:image/avif;base64,AAAA");
  const item = render("![icon](/project/icon.avif)", "/project");
  const image = item.querySelector("img")!;
  await vi.waitFor(() => expect(image.src).toContain("data:image/avif"));
  image.dispatchEvent(new Event("error"));
  expect(item.textContent).toContain("图片加载失败 (icon)");
  expect(item.querySelector("[data-agent-image-preview]")).toBeNull();
});
