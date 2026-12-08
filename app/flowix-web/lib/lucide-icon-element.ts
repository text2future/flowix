/**
 * 手写 lucide 图标的 DOM 构造器。
 *
 * 为什么要绕开 `lucide-react` + `renderToStaticMarkup`：那条路只为把图标变成
 * HTML 字符串，就把整个 `react-dom/server`（实测 184.6KB）拖进了客户端 bundle。
 * 这里改成直接拼 SVG 节点，path 数据逐条抄自
 * `node_modules/lucide-react/dist/esm/icons/<name>.mjs` 的 `__iconNode`，
 * 属性与 lucide 的 `defaultAttributes` 一致，产出 DOM 与 React 渲染等价。
 *
 * 新增图标：去 node_modules/lucide-react/dist/esm/icons/<name>.mjs 抄 `__iconNode`，
 * 键名就是文件名的 kebab-case（同时也是 `lucide-<name>` 类名）。
 */
const SVG_NS = "http://www.w3.org/2000/svg";

type LucideNodeSpec = readonly (readonly [
  string,
  Readonly<Record<string, string | number>>,
])[];

const LUCIDE_ICON_NODES = {
  check: [["path", { d: "M20 6 9 17l-5-5" }]],
  "chevron-left": [["path", { d: "m15 18-6-6 6-6" }]],
  "chevron-right": [["path", { d: "m9 18 6-6-6-6" }]],
  copy: [
    ["rect", { width: "14", height: "14", x: "8", y: "8", rx: "2", ry: "2" }],
    ["path", { d: "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" }],
  ],
  database: [
    ["ellipse", { cx: "12", cy: "5", rx: "9", ry: "3" }],
    ["path", { d: "M3 5V19A9 3 0 0 0 21 19V5" }],
    ["path", { d: "M3 12A9 3 0 0 0 21 12" }],
  ],
  "file-text": [
    [
      "path",
      {
        d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z",
      },
    ],
    ["path", { d: "M14 2v5a1 1 0 0 0 1 1h5" }],
    ["path", { d: "M10 9H8" }],
    ["path", { d: "M16 13H8" }],
    ["path", { d: "M16 17H8" }],
  ],
  "git-branch": [
    ["path", { d: "M15 6a9 9 0 0 0-9 9V3" }],
    ["circle", { cx: "18", cy: "6", r: "3" }],
    ["circle", { cx: "6", cy: "18", r: "3" }],
  ],
  image: [
    ["rect", { width: "18", height: "18", x: "3", y: "3", rx: "2", ry: "2" }],
    ["circle", { cx: "9", cy: "9", r: "2" }],
    ["path", { d: "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" }],
  ],
  "loader-circle": [["path", { d: "M21 12a9 9 0 1 1-6.219-8.56" }]],
} as const satisfies Record<string, LucideNodeSpec>;

export type LucideIconName = keyof typeof LUCIDE_ICON_NODES;

export interface LucideIconOptions {
  size?: number;
  className?: string;
}

/** 与 `lucide-react` 默认属性 + `<Icon size strokeWidth={2} aria-hidden />` 等价。 */
export function createLucideIconElement(
  name: LucideIconName,
  { size = 24, className }: LucideIconOptions = {},
): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  const svgAttributes: Record<string, string | number> = {
    xmlns: SVG_NS,
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 2,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    class: className ? `lucide lucide-${name} ${className}` : `lucide lucide-${name}`,
    "aria-hidden": "true",
  };
  for (const [attribute, value] of Object.entries(svgAttributes)) {
    svg.setAttribute(attribute, String(value));
  }
  for (const [tag, attributes] of LUCIDE_ICON_NODES[name]) {
    const child = document.createElementNS(SVG_NS, tag);
    for (const [attribute, value] of Object.entries(attributes)) {
      child.setAttribute(attribute, String(value));
    }
    svg.append(child);
  }
  return svg;
}
