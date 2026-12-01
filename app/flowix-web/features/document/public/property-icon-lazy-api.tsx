import { useEffect, useState, type ComponentType } from 'react';

import type { PropertyIconPickerPanelProps } from '../properties/icon-picker-panel';

/**
 * 属性图标表（`property-icons`，1400 余条 `new URL(...)`，约 500KB raw /
 * 150KB gzip）的唯一按需入口。
 *
 * 为什么必须有这一层：图标表是**数据**，不是代码 —— 绝大多数文档、表格视图和
 * 集合都没有自定义图标。静态 `import { getPropertyIconOption }` 会把整张表钉进
 * 引用者的 chunk，而 editor / 多维表格 / 智能体的这些渲染路径都在首开图里，于是
 * 「打开任意一篇笔记」都要为它付一次下载。
 *
 * 两种消费方式，共用同一份缓存：
 *   - React 渲染：`usePropertyIconSrc` / `LazyPropertyIcon`（表到位后自动重渲染）；
 *   - 原生 DOM 渲染（ProseMirror NodeView、模板字符串拼出的卡片）：先
 *     `peekPropertyIcon` 探测，未命中再 `loadPropertyIconLookup()` 回填，回填前
 *     用 `element.isConnected` 判断占位是否还在文档里。
 *
 * 约定与 `notebook-tree-row` / `collection-files-tab` 一致：先渲染默认图标（或
 * 不渲染），表到位后回填。返回值是 `undefined` / `null` 时表示「还没有 / 没有
 * 这个图标」，调用方因此只会在真的存在图标时才显示 `img`。
 *
 * 注意：这里**不能**从 `property-icons` 做值导入，否则又把它拉回静态图。查表结果
 * 用结构化类型声明，避免任何形式的运行时边。
 */

export interface PropertyIconLookupResult {
  readonly value: string;
  readonly label: string;
  readonly src: string;
}

type PropertyIconLookup = (value: string) => PropertyIconLookupResult | null;

let lookup: PropertyIconLookup | null = null;
let loading: Promise<PropertyIconLookup | null> | null = null;

/** 表已加载时同步返回结果；未加载返回 null（且不触发加载）。 */
export function peekPropertyIcon(value: string): PropertyIconLookupResult | null {
  return lookup ? lookup(value) : null;
}

/**
 * 触发一次图标表加载（幂等），解析后返回查表函数；失败返回 null。
 * 调用方通常在 peek 未命中时调用，拿到结果再回填已经挂在 DOM 上的占位元素。
 */
export function loadPropertyIconLookup(): Promise<PropertyIconLookup | null> {
  if (lookup) return Promise.resolve(lookup);
  if (!loading) {
    loading = import('./property-icon-options-api')
      .then((module) => {
        lookup = module.getPropertyIconOption;
        return lookup;
      })
      .catch(() => {
        // 加载失败保持 null: 图标位留空, 不影响其余内容的渲染。
        loading = null;
        return null;
      });
  }
  return loading;
}

/** 仅供测试: 重置模块级缓存。 */
export function resetPropertyIconLookupForTest(): void {
  lookup = null;
  loading = null;
}

/**
 * 单值图标 URL。表未加载时返回 `undefined`（同时触发加载），到位后重渲染。
 *
 * 表已加载时**同步**返回（`peekPropertyIcon`）：侧边栏树、列表虚拟滚动会反复
 * 挂载/卸载同一个图标位，如果每次都先渲染占位再回填，切页时会看到图标闪一下。
 * 状态里带上 `value` 是为了丢弃「值已换掉、回调才到」的过期结果。
 *
 * 不要在渲染循环里调用；需要逐项渲染时用 `LazyPropertyIcon`。
 */
export function usePropertyIconSrc(value: string | null | undefined): string | undefined {
  const [resolved, setResolved] = useState<{ value: string | null | undefined; src?: string }>(
    () => ({ value, src: peekPropertyIcon(value ?? '')?.src }),
  );
  useEffect(() => {
    let active = true;
    if (!value) {
      setResolved({ value, src: undefined });
      return () => { active = false; };
    }
    const peeked = peekPropertyIcon(value);
    if (peeked) {
      setResolved({ value, src: peeked.src });
      return () => { active = false; };
    }
    setResolved({ value, src: undefined });
    void loadPropertyIconLookup().then((resolve) => {
      if (active) setResolved({ value, src: resolve?.(value)?.src });
    });
    return () => { active = false; };
  }, [value]);
  if (resolved.value === value) return resolved.src;
  // 值刚换掉、effect 还没跑: 能同步查到就先用查到的, 避免闪回默认图标。
  return peekPropertyIcon(value ?? '')?.src;
}

/**
 * 列表/画廊里逐项渲染图标的位置用的组件包装 —— `useEffect` 不能出现在 `map`
 * 回调里，所以把 hook 收进一个元素。
 */
export function LazyPropertyIcon({ value, className = 'h-4 w-4 shrink-0 object-contain' }: {
  value: string | null | undefined;
  className?: string;
}) {
  const src = usePropertyIconSrc(value);
  if (!src) return null;
  return <img src={src} alt="" aria-hidden="true" draggable={false} className={className} />;
}

/**
 * 图标选择面板的按需版本。
 *
 * 面板本身要铺整个图标库（分类 + 上千个条目），静态引用它会把它和图标表一起钉进
 * 调用方的 chunk —— 集合图标按钮、标题栏入口都在首开路径上，但它们只有在用户
 * **真的点开**时才需要这个面板。所以这里把 import 推到「第一次渲染」：
 * 未加载时占位一个固定高度的空盒，避免弹层尺寸跳动。
 */
export function LazyPropertyIconPickerPanel(props: PropertyIconPickerPanelProps) {
  const [Panel, setPanel] = useState<ComponentType<PropertyIconPickerPanelProps> | null>(null);
  useEffect(() => {
    let active = true;
    void import('./property-display-api').then((module) => {
      if (active) setPanel(() => module.PropertyIconPickerPanel);
    });
    return () => { active = false; };
  }, []);
  if (!Panel) return <div className="h-[248px]" aria-hidden="true" />;
  return <Panel {...props} />;
}
