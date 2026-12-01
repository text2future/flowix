/**
 * 属性预设注册表：`properties` feature 对外的唯一入口。
 *
 * 分三层，按「调用方到底要知道多少」排列：
 *
 * 1. **字段列表**（render 用）：`usePropertyPresets()` / `getPropertyPresets()`。
 *    返回的数组已含系统字段，顺序即展示顺序。多数调用方只需要这个。
 * 2. **注册表快照**（要区分系统 / 用户 / 已删除）：`usePropertyRegistry()` /
 *    `getPropertyRegistry()`。返回 `PropertiesConfig` 的只读视图，调用方看得见
 *    「有哪些字段、哪个是系统字段、哪些被删过」，但看不见 store。
 * 3. **写入与生命周期**：`savePropertyPreset` / `persistPropertyRegistry`，以及
 *    `loadPropertyRegistry` / `ensurePropertyRegistryLoaded` /
 *    `isPropertyRegistryLoaded`。
 *
 * 这个文件**不再导出 store hook**（`usePropertyPresetStore`）。之前外部用
 * `getState().registry` / `(state) => state.loaded`，等于把 zustand 的 state 形状
 * 写进了 7 个 feature 的源码：store 改字段名时编译期没人报错，只有运行时读到
 * `undefined`。现在形状只在本文件与 store 内部出现，跨 feature 一律走上面三层。
 *
 * 内部模块（`property-preset-service` 等）仍直接用 store —— 同 feature 内知道
 * 形状是合理的，多包一层没有收益。
 */
import { useMemo, useSyncExternalStore } from 'react';
import { usePropertyPresetStore } from '../property-preset-store';
import type { PropertiesConfig, PropertyFieldConfig } from '../types';

export {
  getPropertyPresets,
  getRetiredPropertyKind,
  persistPropertyRegistry,
  sanitizePropertiesConfig,
  savePropertyPreset,
  subscribePropertyPresets,
} from '../property-preset-store';

export type {
  PropertiesConfig,
  PropertyFieldConfig,
  PropertyFieldType,
  PropertyPresetOption,
} from '../types';

/**
 * 注册表快照：系统 / 用户 / 已删除三段分开，未做「系统在前」的拼接。
 *
 * 三段数组本身是可变的（调用方常要传给 `movePropertyField` 这类「拿新数组」的
 * 纯函数），但属性是 `readonly`：快照一旦拿到，就不该再被写。引用同一份 store
 * 数组，改它等于绕过 store 的乐观更新与订阅。
 */
export interface PropertyRegistrySnapshot {
  readonly fields: PropertyFieldConfig[];
  readonly systemFields: PropertyFieldConfig[];
  readonly deletedFields: PropertyFieldConfig[];
}

const EMPTY_SNAPSHOT: PropertyRegistrySnapshot = { fields: [], systemFields: [], deletedFields: [] };

/**
 * 快照按「store 里的 registry 引用」缓存。两个理由：
 *   - `useSyncExternalStore` 的 getSnapshot 必须返回稳定引用，否则陷入无限重渲染；
 *   - 非 React 调用方（笔记列表筛选）用 `snapshot !== previous` 判断要不要重算，
 *     每次返回新对象会让缓存永远失效。
 */
let cachedRegistry: PropertiesConfig | null = null;
let cachedSnapshot: PropertyRegistrySnapshot = EMPTY_SNAPSHOT;

function toSnapshot(registry: PropertiesConfig): PropertyRegistrySnapshot {
  if (registry === cachedRegistry) return cachedSnapshot;
  cachedRegistry = registry;
  cachedSnapshot = {
    fields: registry.fields ?? [],
    systemFields: registry.systemFields ?? [],
    deletedFields: registry.deletedFields ?? [],
  };
  return cachedSnapshot;
}

/**
 * 当前注册表快照。**不要**在 render 里直接调用（不会触发重渲染）；渲染用
 * `usePropertyRegistry()` 或 `usePropertyPresets()`。
 *
 * 同一份 registry 返回同一个对象：可以用 `!==` 判断「注册表变过没变」。
 */
export function getPropertyRegistry(): PropertyRegistrySnapshot {
  return toSnapshot(usePropertyPresetStore.getState().registry);
}

/** 注册表是否已从存储读进来过（决定要不要先 `ensurePropertyRegistryLoaded`）。 */
export function isPropertyRegistryLoaded(): boolean {
  return usePropertyPresetStore.getState().loaded;
}

/** 触发一次读取。store 内部用序号丢弃过期结果，所以重复调用是安全的。 */
export function loadPropertyRegistry(): Promise<void> {
  return usePropertyPresetStore.getState().load();
}

/**
 * 「没加载就别用，先加载」—— 调用方拿注册表做判断前的统一写法，省掉每个调用点
 * 自己写 `if (!loaded) await load()`。
 */
export async function ensurePropertyRegistryLoaded(): Promise<void> {
  if (isPropertyRegistryLoaded()) return;
  await loadPropertyRegistry();
}

/** 按 id 找字段（系统 + 用户），找不到返回 undefined。 */
export function getPropertyField(id: string): PropertyFieldConfig | undefined {
  const registry = usePropertyPresetStore.getState().registry;
  return [...(registry.systemFields ?? []), ...registry.fields].find((field) => field.id === id);
}

/** 系统字段不允许改名 / 删除 / 改类型，改动入口需要这个判断。 */
export function isSystemPropertyField(id: string): boolean {
  return Boolean(usePropertyPresetStore.getState().registry.systemFields?.some((field) => field.id === id));
}

/** 订阅注册表变化；用于非 React 的缓存失效（笔记列表筛选、表格绑定）。 */
export function subscribePropertyRegistry(listener: () => void): () => void {
  let previous = usePropertyPresetStore.getState().registry;
  return usePropertyPresetStore.subscribe((state) => {
    if (state.registry === previous) return;
    previous = state.registry;
    listener();
  });
}

/** 渲染中跟随注册表变化：返回快照，`fields` / `systemFields` 引用随 store 更新。 */
export function usePropertyRegistry(): PropertyRegistrySnapshot {
  return useSyncExternalStore(subscribePropertyRegistry, getPropertyRegistry, () => EMPTY_SNAPSHOT);
}

/** 注册表是否已加载（偏好设置页据此决定要不要补一次读取）。 */
export function usePropertyRegistryLoaded(): boolean {
  return useSyncExternalStore(subscribePropertyRegistry, isPropertyRegistryLoaded, () => false);
}

/** 当前生效的属性字段列表（系统字段在前），随注册表变化重渲染。 */
export function usePropertyPresets() {
  const registry = usePropertyPresetStore((state) => state.registry);
  const fields = useMemo(
    () => [...(registry.systemFields ?? []), ...registry.fields],
    [registry],
  );
  return { fields };
}
