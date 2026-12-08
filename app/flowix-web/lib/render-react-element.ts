import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

/**
 * 把一棵 React 元素同步渲染成一个游离 DOM 节点。
 *
 * 用途只有一个：替代 `renderToStaticMarkup(...)` + `template.innerHTML` 把图标
 * 变成节点的老写法。那条路会把整个 `react-dom/server`（实测 184.6KB）拖进客户端
 * bundle，只为换一个字符串；这里改用本来就在包里的客户端渲染器，渲染到临时容器、
 * 取出子节点、立即卸载，产出完全一致（含 hooks、`useId` 前缀）。
 *
 * 代价是「建 root + 渲染 + 卸载」的一次性开销，**只适合低频、一次成型的图标**，
 * 不要放进消息列表这类高频路径（那种场景请直接拼 SVG，见 `lucide-icon-element.ts`）。
 */
export function renderReactElementToDom<T extends Element = SVGSVGElement>(
  element: ReactElement,
  options: { identifierPrefix?: string } = {},
): T {
  const host = document.createElement("div");
  const root = createRoot(host, options.identifierPrefix ? { identifierPrefix: options.identifierPrefix } : undefined);
  flushSync(() => root.render(element));
  const child = host.firstElementChild;
  // 卸载会把节点从 host 上摘掉，但引用仍然有效，可以挂到别处去。
  root.unmount();
  if (!(child instanceof Element)) {
    throw new Error("renderReactElementToDom: element rendered nothing");
  }
  return child as T;
}
