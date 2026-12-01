import type { Editor } from '@tiptap/core';
import type { DocumentResourceContext } from '@/lib/document-resource-context';
import type { EditorImageContext } from './editor-image-source';
import type { createEnterScrollController } from './enter-scroll';
import type { EditorLinkContext } from './editor-link-resolution';
import type { PendingExternalContent } from './markdown-editor-types';

/**
 * 编辑器实例常驻。
 *
 * 每次打开文档都 `new Editor` 意味着：51 个扩展重新 configure、schema 重建、
 * 60 余个 ProseMirror plugin 重新 init、10 余个 plugin view 与全局监听重新挂载。
 * 这段开销与文档内容无关，是打开耗时里最大的一块固定成本。
 *
 * 这里的做法是：按「宿主列」（workspace host）持有一个 Editor 实例，并把它的
 * DOM 容器放在一个游离的 div 里。文档容器重挂时，只把这个 div 挪进新的挂载点、
 * 换掉文档内容，Editor 本身不销毁。
 *
 * 关键在于共享 ref：扩展在构造期捕获的是一组 getter（附件上下文、链接上下文、
 * 图片上下文、占位符……），这些 getter 必须读到一个跨组件实例存活的对象，
 * 否则切到第二篇文档后它们仍然指向前一个组件实例的 ref，拿到的是旧路径。
 * 所有跨文档需要更新的输入都放在 `refs` 里，由当前挂载的组件实例每次渲染刷新。
 */

export interface SharedRef<T> {
  current: T;
}

export interface ResidentEditorRefs {
  content: SharedRef<string>;
  editable: SharedRef<boolean>;
  composing: SharedRef<boolean>;
  applyingExternalContent: SharedRef<boolean>;
  localEditVersion: SharedRef<number>;
  pendingExternalContent: SharedRef<PendingExternalContent | null>;
  /** 已载入编辑器的文档标识；与当前文档不同才需要 setContent。 */
  documentKey: SharedRef<string | null>;
  linkContext: SharedRef<EditorLinkContext | undefined>;
  imageContext: SharedRef<EditorImageContext | undefined>;
  placeholder: SharedRef<string>;
  attachment: SharedRef<{
    ownerPath?: string;
    getAttachmentContext?: () => DocumentResourceContext;
  }>;
  onChange: SharedRef<((markdown: string) => void) | undefined>;
  onDirty: SharedRef<(() => void) | undefined>;
  onEditingFinished: SharedRef<(() => void) | undefined>;
  onFocusTitle: SharedRef<(() => void) | undefined>;
  onAppendToTitle: SharedRef<
    ((title: string) => void | boolean | Promise<boolean>) | undefined
  >;
  onEditorScroll: SharedRef<((scrollTop: number) => void) | undefined>;
  openComponentPicker: SharedRef<((editor: Editor) => void) | null>;
  onPropertyAreaHoverChange: SharedRef<((hovered: boolean) => void) | undefined>;
  onViewSourceMode: SharedRef<(() => void) | undefined>;
  /** 属性区路由标识随文档变化，Frontmatter 通过 getter 现取。 */
  propertyTargetId: SharedRef<string | undefined>;
  transitionId: SharedRef<number | null>;
  /**
   * 编辑器事件（onUpdate / onBlur）在创建时被注册成 emitter 监听，
   * setOptions 不会重新绑定。所以它们只能读这里，由当前挂载实例刷新。
   */
  pendingDirty: SharedRef<boolean>;
  markDirty: SharedRef<() => void>;
  flushNow: SharedRef<() => void>;
  /** 滚动容器属于当前挂载，但编辑器回调总要落在当前这一个上。 */
  scrollElement: SharedRef<HTMLDivElement | null>;
  enterScroll: SharedRef<ReturnType<typeof createEnterScrollController> | null>;
}

export interface ResidentEditorRuntime {
  key: string;
  editor: Editor | null;
  /** 游离容器，class 为 `editor-document-body`；承载 ProseMirror 的 view.dom。 */
  containerEl: HTMLDivElement | null;
  refs: ResidentEditorRefs;
  /** 释放后延迟销毁，避免文件树 ↔ 文档之间的来回切换反复重建。 */
  destroyTimer: number | null;
  /**
   * 当前接管这个实例的挂载，用来避免同一个宿主列上并存的两个视图
   * （例如同一篇文档的第二个视图）互相抢走对方的 DOM 容器。
   */
  owner: object | null;
}

/** 释放到真正销毁之间的宽限期。 */
export const RESIDENT_EDITOR_IDLE_DESTROY_MS = 20_000;

function ref<T>(current: T): SharedRef<T> {
  return { current };
}

export function createResidentEditorRefs(): ResidentEditorRefs {
  return {
    content: ref(''),
    editable: ref(true),
    composing: ref(false),
    applyingExternalContent: ref(false),
    localEditVersion: ref(0),
    pendingExternalContent: ref<PendingExternalContent | null>(null),
    documentKey: ref<string | null>(null),
    linkContext: ref<EditorLinkContext | undefined>(undefined),
    imageContext: ref<EditorImageContext | undefined>(undefined),
    placeholder: ref(''),
    attachment: ref({}),
    onChange: ref<((markdown: string) => void) | undefined>(undefined),
    onDirty: ref<(() => void) | undefined>(undefined),
    onEditingFinished: ref<(() => void) | undefined>(undefined),
    onFocusTitle: ref<(() => void) | undefined>(undefined),
    onAppendToTitle: ref<
      ((title: string) => void | boolean | Promise<boolean>) | undefined
    >(undefined),
    onEditorScroll: ref<((scrollTop: number) => void) | undefined>(undefined),
    openComponentPicker: ref<((editor: Editor) => void) | null>(null),
    onPropertyAreaHoverChange: ref<((hovered: boolean) => void) | undefined>(undefined),
    onViewSourceMode: ref<(() => void) | undefined>(undefined),
    propertyTargetId: ref<string | undefined>(undefined),
    transitionId: ref<number | null>(null),
    pendingDirty: ref(false),
    markDirty: ref<() => void>(() => {}),
    flushNow: ref<() => void>(() => {}),
    scrollElement: ref<HTMLDivElement | null>(null),
    enterScroll: ref<ReturnType<typeof createEnterScrollController> | null>(null),
  };
}

const runtimes = new Map<string, ResidentEditorRuntime>();

export function acquireResidentEditorRuntime(key: string): ResidentEditorRuntime {
  const existing = runtimes.get(key);
  if (existing) {
    if (existing.destroyTimer !== null) {
      window.clearTimeout(existing.destroyTimer);
      existing.destroyTimer = null;
    }
    return existing;
  }
  const runtime: ResidentEditorRuntime = {
    key,
    editor: null,
    containerEl: null,
    refs: createResidentEditorRefs(),
    destroyTimer: null,
    owner: null,
  };
  runtimes.set(key, runtime);
  return runtime;
}

/** 把常驻容器从当前挂载点摘下来，Editor 保持存活。 */
export function detachResidentEditorRuntime(runtime: ResidentEditorRuntime): void {
  runtime.containerEl?.remove();
}

/**
 * 取消待执行的销毁。
 *
 * 卸载与重新挂载可能落在两个相邻的提交里（React 严格模式重复执行 effect、
 * 或同一列在两个 surface 间切换），此时 release 已经排了一个销毁定时器，
 * 新挂载必须把它撤掉，否则会销毁一个刚接手的实例。
 */
export function retainResidentEditorRuntime(runtime: ResidentEditorRuntime): void {
  if (runtime.destroyTimer !== null) {
    window.clearTimeout(runtime.destroyTimer);
    runtime.destroyTimer = null;
  }
}

/**
 * 文档容器卸载后调用：实例继续留在内存里等下一篇文档接管，
 * 超过宽限期仍未被接管才真正销毁。
 */
export function releaseResidentEditorRuntime(
  runtime: ResidentEditorRuntime,
  options?: { destroyAfterMs?: number },
): void {
  detachResidentEditorRuntime(runtime);
  if (!runtime.editor || runtime.editor.isDestroyed) {
    disposeResidentEditorRuntime(runtime);
    return;
  }
  if (runtime.destroyTimer !== null) window.clearTimeout(runtime.destroyTimer);
  const delay = options?.destroyAfterMs ?? RESIDENT_EDITOR_IDLE_DESTROY_MS;
  runtime.destroyTimer = window.setTimeout(() => {
    runtime.destroyTimer = null;
    disposeResidentEditorRuntime(runtime);
  }, delay);
}

export function disposeResidentEditorRuntime(runtime: ResidentEditorRuntime): void {
  if (runtime.destroyTimer !== null) {
    window.clearTimeout(runtime.destroyTimer);
    runtime.destroyTimer = null;
  }
  detachResidentEditorRuntime(runtime);
  const editor = runtime.editor;
  runtime.editor = null;
  runtime.containerEl = null;
  runtime.refs.documentKey.current = null;
  if (runtimes.get(runtime.key) === runtime) runtimes.delete(runtime.key);
  if (editor && !editor.isDestroyed) {
    try {
      editor.destroy();
    } catch {
      // 销毁失败不应把卸载流程带崩。
    }
  }
}

/** 测试与「切换文档类型」时使用：清掉所有常驻实例。 */
export function resetResidentEditorRuntimes(): void {
  for (const runtime of [...runtimes.values()]) disposeResidentEditorRuntime(runtime);
}

export function residentEditorRuntimeCount(): number {
  return runtimes.size;
}
