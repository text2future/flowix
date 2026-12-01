import { useDocumentAttachmentContext } from './use-document-attachment-context';
import { useEditorImageSources } from './use-editor-image-sources';
import { useSessionViewChannel } from '@features/workspace/public/session-view-state-api';
import { useDeferredMarkdownSerialization } from './use-deferred-markdown-serialization';
import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useCallback, type MouseEvent as ReactMouseEvent } from 'react';
import { useShortcutScope } from '@features/shortcuts';
import { useEditorShortcutHandlers } from './use-editor-shortcut-handlers';
import { TableAxisMenu } from '@features/editor/extensions/table/table-axis-menu';
import { SelectionBubbleMenu } from '@features/editor/components/selection-bubble-menu';
import { HeadingOutlineNavigation } from '@features/editor/components/heading-outline-navigation';
import { DragContextMenu } from '@features/editor/components/drag-context-menu';
import { attachLinkHoverTooltip } from '@features/editor/components/link-hover-tooltip';
import { navigateToHeadingAnchor } from '@features/editor/components/heading-anchor-navigation';
import { CustomComponentPickerDialog } from '@features/editor/extensions/custom-component/custom-component-picker-dialog';
import {
  registerCustomComponentEditorTarget,
  type NotebookCustomComponent,
} from '@features/editor/public/custom-component-api';
import { pasteClipboardSnapshot } from '@features/editor/extensions/paste-rules';
import type { ClipboardSnapshot } from '@features/editor/extensions/paste-rules/clipboard';
import { serializeTableSelection } from '@features/editor/extensions/paste-rules/table-cell-paste';
import { SearchReplacePanel } from '@features/editor/extensions/search-replace/search-replace-panel';
import { REPLACE_PROTECTED_COMMENTS_META } from '@features/editor/extensions/protected-comment/protected-comment';
import { translate, useI18n } from '@/lib/i18n';
import { samePath } from '@/lib/path';
import { toast } from '@/lib/toast';
import { getCurrentAppLanguage } from '@features/preferences/public/runtime-api';
import { markDocumentOpenTrace } from '@/lib/document-open-perf';
import { perfMark } from '@/lib/perf-probe';
import { createLogger } from '@/lib/logger';
import { OverlayScrollbar } from '@shared/ui/overlay-scrollbar';
import { CodeBlockShiki } from '@features/editor/extensions/codeblock-shiki/codeblock-shiki';
import { createMarkdownEditorExtensions, serializeEditorMarkdown } from './markdown-editor-extensions';
import {
  createEmptyParagraph,
  focusEmptyParagraphAfterMedia,
  getEditableBodyStart,
  isBlankEditorDocument,
} from './editor-body-navigation';
import { attachEditorViewRecovery } from './editor-view-recovery';
import { focusTerminalBlockGap } from './extensions/block-gap-cursor/block-gap-cursor';
import { isSlashMenuOpen } from './extensions/slash-menu/slash-menu';
import { normalizeTaskItemPlaceholders, resetEditorHistory } from './editor-document-reset';
import { useSearchPanelState } from './use-search-panel-state';
import { removeEmbeddedAgentCards } from './remove-embedded-agent-cards';
import { createEnterScrollController } from './enter-scroll';
import { useFirstVisibleFrameTrace } from './use-first-visible-frame-trace';
import {
  acquireResidentEditorRuntime,
  createResidentEditorRefs,
  releaseResidentEditorRuntime,
  retainResidentEditorRuntime,
  type ResidentEditorRefs,
  type ResidentEditorRuntime,
} from './editor-resident-runtime';

import type { MarkdownEditorProps, MarkdownEditorHandle } from './markdown-editor-types';
export type { MarkdownEditorHandle } from './markdown-editor-types';

const editorPerfLogger = createLogger('perf:open-doc');

/**
 * 可编辑态也体现在 DOM 属性上（只读时保留可聚焦与 aria 描述）。
 * 复用常驻实例时 `new Editor` 的 editorProps.attributes 不会重新生效，需要显式同步。
 */
function applyEditableDomAttributes(editor: Editor, editable: boolean): void {
  if (editor.isDestroyed) return;
  const dom = editor.view.dom;
  if (editable) {
    dom.removeAttribute('tabindex');
    dom.removeAttribute('aria-readonly');
    return;
  }
  dom.setAttribute('tabindex', '0');
  dom.setAttribute('aria-readonly', 'true');
}

export const MarkdownEditor = forwardRef<MarkdownEditorHandle, MarkdownEditorProps>(function MarkdownEditor({
  ownerPath,
  getAttachmentContext,
  propertyTargetId,
  onPropertyAreaHoverChange,
  onViewSourceMode,
  transitionId = null,
  content,
  editable = true,
  placeholder,
  onChange,
  onDirty,
  className,
  onEditorScroll,
  autoFocus = false,
  onBeforeCreate,
  searchPanelOpen = false,
  onSearchPanelOpenChange,
  onEditingFinished,
  onFocusTitle,
  onAppendToTitle,
  linkContext,
  imageContext,
  header,
  residentKey,
  documentKey,
}, ref) {
  const { t } = useI18n();
  const resolvedPlaceholder = placeholder || t('editor.placeholder');
  // 常驻实例：按宿主列持有一个 Editor，文档切换只换内容与挂载点。
  // 扩展在构造期捕获的 getter 必须读到跨组件实例存活的 ref —— 否则切到第二篇
  // 文档后它们仍指向前一个实例的 ref，拿到的是上一篇文档的路径与上下文。
  const residentRuntimeRef = useRef<ResidentEditorRuntime | null>(null);
  if (residentKey && residentRuntimeRef.current === null) {
    residentRuntimeRef.current = acquireResidentEditorRuntime(residentKey);
  }
  const residentRuntime = residentRuntimeRef.current;
  // 标识本次挂载。同一列上若同时存在第二个视图（同一篇文档的第二处展示），
  // 它不能接管已属于前一个视图的实例，否则会把对方的 DOM 容器挪走。
  const mountTokenRef = useRef<object>({});
  const localRefsRef = useRef<ResidentEditorRefs | null>(null);
  if (localRefsRef.current === null) localRefsRef.current = createResidentEditorRefs();
  const refs = residentRuntime ? residentRuntime.refs : localRefsRef.current;
  const {
    content: contentRef,
    editable: editableRef,
    composing: isComposingRef,
    applyingExternalContent: isApplyingExternalContentRef,
    localEditVersion: localEditVersionRef,
    pendingExternalContent: pendingExternalContentRef,
    documentKey: loadedDocumentKeyRef,
    linkContext: linkContextRef,
    imageContext: imageContextRef,
    placeholder: resolvedPlaceholderRef,
    attachment: attachmentInputRef,
    onChange: onChangeRef,
    onDirty: onDirtyRef,
    onEditingFinished: onEditingFinishedRef,
    onFocusTitle: onFocusTitleRef,
    onAppendToTitle: onAppendToTitleRef,
    onEditorScroll: onEditorScrollRef,
    openComponentPicker: openComponentPickerRef,
    onPropertyAreaHoverChange: propertyAreaHoverChangeRef,
    onViewSourceMode: viewSourceModeRef,
    propertyTargetId: propertyTargetIdValueRef,
    transitionId: transitionIdValueRef,
    pendingDirty: pendingDirtyRef,
    markDirty: markDirtyRef,
    flushNow: flushNowRef,
    scrollElement: elementRef,
    enterScroll: enterScrollRef,
  } = refs;

  // placeholder 是 mount effect 的输入字符串，但本身不应成为 mount 的依赖：
  // i18n 切换会让 resolvedPlaceholder 重新生成，导致 Editor 被 destroy→重建，
  // 重建间隙各 extension 读 view.dom 触发 "editor view is not available"。
  // 这里把最新值放在 ref 里：mount 时读取，placeholder 回调始终拿最新值；
  // 运行时通过下面的同步 effect dispatch meta 触发重新装饰。
  resolvedPlaceholderRef.current = resolvedPlaceholder;
  // The channel already scopes state by session and navigation entry.
  const recovery = useSessionViewChannel('markdown');
  const recoveryChannelRef = useRef(recovery);
  recoveryChannelRef.current = recovery;
  const viewRecoveryRef = useRef<ReturnType<typeof attachEditorViewRecovery> | null>(null);
  const editorMountRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);
  const [editorInstance, setEditorInstance] = useState<Editor | null>(null);
  const [componentPickerRequest, setComponentPickerRequest] = useState<{
    editor: Editor;
    notebookId: string;
    notebookPath: string;
  } | null>(null);
  const [isSearchPanelOpen, handleSearchPanelOpenChange] = useSearchPanelState(
    searchPanelOpen,
    onSearchPanelOpenChange,
  );
  onEditorScrollRef.current = onEditorScroll;
  onChangeRef.current = onChange;
  onDirtyRef.current = onDirty;
  onEditingFinishedRef.current = onEditingFinished;
  onFocusTitleRef.current = onFocusTitle;
  onAppendToTitleRef.current = onAppendToTitle;
  editableRef.current = editable;
  const persistNormalizedContent = useCallback((value: string): void => { if (editableRef.current) onChangeRef.current?.(value); }, []);
  linkContextRef.current = linkContext;
  imageContextRef.current = imageContext;
  propertyTargetIdValueRef.current = propertyTargetId;
  transitionIdValueRef.current = transitionId;
  propertyAreaHoverChangeRef.current = onPropertyAreaHoverChange;
  viewSourceModeRef.current = onViewSourceMode;

  useEditorImageSources(editorRef, imageContext);

  const {
    getContext: getCurrentAttachmentContext,
    getOwnerPath: getCurrentAttachmentOwnerPath,
    getDocumentPath: getCurrentDocumentPath,
  } = useDocumentAttachmentContext(ownerPath, getAttachmentContext, attachmentInputRef);

  const openComponentPicker = useCallback((editor: Editor) => {
    const context = getCurrentAttachmentContext();
    if (!context.notebookId || !context.rootPath) {
      toast.error(translate(getCurrentAppLanguage(), 'editor.slash.componentRequiresNotebook'));
      return;
    }
    setComponentPickerRequest({
      editor,
      notebookId: context.notebookId,
      notebookPath: context.rootPath,
    });
  }, [getCurrentAttachmentContext]);
  // 组件选择器的打开状态属于当前挂载的实例；常驻实例里的 SlashMenu 在构造期
  // 只捕获一次回调，所以要走 ref 让最新实例接管。
  openComponentPickerRef.current = openComponentPicker;

  const insertPickedComponent = useCallback((component: NotebookCustomComponent): boolean => {
    const request = componentPickerRequest;
    if (!request || request.editor !== editorRef.current || request.editor.isDestroyed || !request.editor.isEditable) {
      return false;
    }
    if (getCurrentAttachmentContext().notebookId !== request.notebookId) return false;
    return request.editor.chain().focus().insertCustomComponent(component).run();
  }, [componentPickerRequest, getCurrentAttachmentContext]);

  const {
    pendingDirtyRef: pendingSerializeDirtyRef,
    clearTimer: clearSerializeTimer,
    flush: serializePendingChanges,
    schedule: schedulePendingSerialization,
  } = useDeferredMarkdownSerialization({
    editorRef,
    contentRef,
    isComposingRef,
    onChangeRef,
    onDirtyRef,
    pendingDirtyRef,
  });

  // 编辑器的 onUpdate / onBlur 在创建时被注册成 emitter 监听，setOptions 不会
  // 重新绑定；复用实例后它们仍然指向前一个挂载的闭包。所以只让它们读这两个
  // 共享入口，由当前挂载每次渲染刷新。
  markDirtyRef.current = () => {
    pendingDirtyRef.current = true;
    schedulePendingSerialization();
  };
  flushNowRef.current = () => {
    serializePendingChanges({ force: true });
  };

  const transitionIdRef = useRef(transitionId);
  transitionIdRef.current = transitionId;
  const logEditorPerf = useCallback((label: string, startedAt: number, meta?: Record<string, unknown>) => {
    editorPerfLogger.info(label, {
      elapsedMs: Math.round((performance.now() - startedAt) * 10) / 10,
      contentChars: contentRef.current.length,
      ...meta,
    });
    markDocumentOpenTrace(transitionIdRef.current, `editor:${label}`, {
      contentChars: contentRef.current.length,
      stageElapsedMs: Math.round((performance.now() - startedAt) * 10) / 10,
      ...meta,
    });
  }, []);

  const editorMountInputsRef = useRef({
    ownerPath, propertyTargetId, onPropertyAreaHoverChange, onViewSourceMode,
    autoFocus, onBeforeCreate, transitionId,
  });
  editorMountInputsRef.current = {
    ownerPath, propertyTargetId, onPropertyAreaHoverChange, onViewSourceMode,
    autoFocus, onBeforeCreate, transitionId,
  };

  // 注册 'editor' scope — 挂载期间 editor.undo / editor.redo 生效,
  // 卸载后 pop, 防止在 memo 列表/弹窗里按 ⌘Z 误触发。
  useShortcutScope('editor');

  const findScrollable = useCallback((el: Element): HTMLElement | null => {
    const style = window.getComputedStyle(el);
    if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
      return el as HTMLElement;
    }
    for (const child of Array.from(el.children)) {
      const found = findScrollable(child);
      if (found) return found;
    }
    return null;
  }, []);

  const applyExternalContent = useCallback((nextContent: string) => {
    const startedAt = performance.now();
    const editor = editorRef.current;
    if (!editor || nextContent === contentRef.current) {
      return;
    }

    // Async local edits can arrive before debounced serialization updates
    // contentRef. If ProseMirror already serializes the same markdown,
    // setContent would clear undo history and make the paste non-undoable.
    const normalizedContent = removeEmbeddedAgentCards(nextContent, getCurrentAttachmentContext().notebookId ?? null, persistNormalizedContent);
    const currentEditorContent = serializeEditorMarkdown(editor, getCurrentDocumentPath());
    if (normalizedContent === currentEditorContent) {
      contentRef.current = normalizedContent;
      return;
    }

    clearSerializeTimer();
    pendingSerializeDirtyRef.current = false;

    const selection = editor.state.selection;
    const scrollEl = elementRef.current ? findScrollable(elementRef.current) : null;
    const scrollTop = scrollEl?.scrollTop ?? 0;
    const scrollLeft = scrollEl?.scrollLeft ?? 0;

    contentRef.current = normalizedContent;
    isApplyingExternalContentRef.current = true;
    try {
      editor
        .chain()
        .setMeta(REPLACE_PROTECTED_COMMENTS_META, true)
        .setMeta('addToHistory', false)
        .setContent(normalizedContent, { contentType: 'markdown', emitUpdate: false })
        .run();
      normalizeTaskItemPlaceholders(editor, normalizedContent);
      resetEditorHistory(editor);
    } finally {
      isApplyingExternalContentRef.current = false;
    }
    logEditorPerf('MarkdownEditor:setContent', startedAt, {
      nextChars: normalizedContent.length,
    });
    perfMark('editor-apply-external-ms', performance.now() - startedAt, {
      chars: nextContent.length,
    });

    const docSize = editor.state.doc.content.size;
    const from = Math.min(selection.from, docSize);
    const to = Math.min(selection.to, docSize);
    editor.commands.setTextSelection({ from, to });
    if (scrollEl) {
      scrollEl.scrollTop = scrollTop;
      scrollEl.scrollLeft = scrollLeft;
    }
  }, [
    clearSerializeTimer, findScrollable,
    getCurrentAttachmentContext,
    getCurrentDocumentPath,
    logEditorPerf,
    pendingSerializeDirtyRef,
    persistNormalizedContent,
  ]);

  const focusBodyStart = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) return;
    // A metadata-only note has no text position until its body is created.
    const { block, position } = getEditableBodyStart(editor);
    if (!block && editor.isEditable) {
      editor.view.dispatch(editor.state.tr.insert(position, createEmptyParagraph(editor)));
    }
    // The frontmatter protection plugin corrects `focus('start')` to the
    // first editable position when a tags/property row is present.
    editor.commands.focus('start');
  }, []);

  const handleEditorSurfaceMouseDown = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !editableRef.current) return;

    const editor = editorRef.current;
    const editorMount = editorMountRef.current;
    if (!editor || editor.isDestroyed || !editorMount) return;
    if (focusTerminalBlockGap(editor.view, event.nativeEvent)) return;
    if (!isBlankEditorDocument(editor)) {
      return;
    }

    // ProseMirror owns clicks on its descendants and can place the caret from
    // the pointer coordinates. For a blank document, handle the whole editor
    // surface explicitly because a click below the empty paragraph can still
    // produce no selection in WebKit/WebView.
    const target = event.target;
    if (target !== event.currentTarget && !(target instanceof Node && editorMount.contains(target))) {
      return;
    }

    focusBodyStart();
    event.preventDefault();
  }, [focusBodyStart]);

  const moveTitleToBody = useCallback((trailingContent: string) => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed || !editor.isEditable) return;

    const { position } = getEditableBodyStart(editor);
    const text = trailingContent.trim().length > 0 ? trailingContent : undefined;
    const tr = editor.state.tr.insert(position, createEmptyParagraph(editor, text));
    // The moved title tail is the existing content at the new body start;
    // keep the caret before it so typing continues at the split point.
    const cursorPosition = position + 1;
    tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPosition), 1));
    tr.scrollIntoView();
    editor.view.dispatch(tr);
    editor.view.focus();
  }, []);

  const pasteToBody = useCallback((snapshot: ClipboardSnapshot) => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed || !editor.isEditable) return false;

    const { block, position } = getEditableBodyStart(editor);
    if (!block) {
      const tr = editor.state.tr
        .insert(position, createEmptyParagraph(editor))
        .setMeta('addToHistory', false);
      tr.setSelection(TextSelection.near(tr.doc.resolve(position + 1), 1));
      editor.view.dispatch(tr);
    } else {
      const selection = TextSelection.near(
        editor.state.doc.resolve(Math.min(position + 1, editor.state.doc.content.size)),
        1,
      );
      editor.view.dispatch(editor.state.tr.setSelection(selection));
    }

    return pasteClipboardSnapshot(editor, snapshot, getCurrentAttachmentOwnerPath());
  }, [getCurrentAttachmentOwnerPath]);

  const handleBackspaceAtBodyStart = useCallback(() => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed || !editor.isEditable) return false;

    const { block, blockIndex, position } = getEditableBodyStart(editor);
    const { selection } = editor.state;
    if (
      !block
      || !selection.empty
      || !selection.$from.parent.isTextblock
      || selection.from !== position + 1
      || (block.type.name !== 'paragraph' && block.type.name !== 'heading')
    ) {
      return false;
    }

    const title = block.textContent.trim();
    if (!title) {
      // An empty paragraph created by title-Enter is still part of the
      // title/body boundary. Backspace should cross that boundary instead of
      // being swallowed by the default paragraph handler.
      if (blockIndex < editor.state.doc.childCount - 1) {
        const tr = editor.state.tr.delete(position, position + block.nodeSize);
        tr.scrollIntoView();
        editor.view.dispatch(tr);
      }
      onFocusTitleRef.current?.();
      return true;
    }

    const removeMergedBodyBlock = () => {
      if (editor.isDestroyed) return;
      const currentBlock = editor.state.doc.nodeAt(position);
      // The async external-file rename may finish after another transaction.
      // Only remove the exact block that was offered to the title.
      if (
        !currentBlock
        || currentBlock.type !== block.type
        || currentBlock.textContent.trim() !== title
      ) return;
      const tr = blockIndex === editor.state.doc.childCount - 1
        ? editor.state.tr.replaceWith(
            position,
            position + currentBlock.nodeSize,
            createEmptyParagraph(editor),
          )
        : editor.state.tr.delete(position, position + currentBlock.nodeSize);
      tr.scrollIntoView();
      editor.view.dispatch(tr);
    };

    const appendResult = onAppendToTitleRef.current?.(title);
    if (appendResult instanceof Promise) {
      void appendResult.then((accepted) => {
        if (accepted) removeMergedBodyBlock();
      }, () => undefined);
      return true;
    }
    if (appendResult === false) return true;
    removeMergedBodyBlock();
    return true;
  }, []);

  useImperativeHandle(ref, () => ({
    flushPendingChanges: () => serializePendingChanges({ force: true }),
    commitPropertyDraft: () => {
      editorRef.current?.view.dom.dispatchEvent(new Event('flowix:editor-flush-drafts'));
    },
    getCurrentMarkdown: () => {
      if (pendingSerializeDirtyRef.current) {
        return serializePendingChanges({ force: true }) ?? contentRef.current;
      }
      return contentRef.current;
    },
    // 标题锚点是语义定位（GitHub slug），富文本视图可直接滚动，无需切源码。
    revealHeadingAnchor: (anchor: string): boolean | null => {
      const editor = editorRef.current;
      if (!editor) return null;
      return navigateToHeadingAnchor(editor.view.dom, `#${anchor}`);
    },
    focusStart: focusBodyStart,
    moveTitleToBody,
    pasteToBody,
  }), [focusBodyStart, moveTitleToBody, pasteToBody, pendingSerializeDirtyRef, serializePendingChanges]);

  useEffect(() => {
    const mountElement = editorMountRef.current;
    if (!mountElement) {
      return;
    }
    const mountInputs = editorMountInputsRef.current;
    const mountStartedAt = performance.now();
    const enterScroll = createEnterScrollController();
    enterScrollRef.current = enterScroll;
    // 用 prop 而不是 contentRef：常驻实例的 contentRef 还留着上一篇文档的内容。
    const previousContent = contentRef.current;
    const initialContent = removeEmbeddedAgentCards(content, getCurrentAttachmentContext().notebookId ?? null, persistNormalizedContent);
    contentRef.current = initialContent;

    // 常驻实例可用：跳过扩展集构建 / schema / plugin / node view 重建，
    // 只换内容与挂载点。这一段是打开耗时里最大的固定成本。
    const mountToken = mountTokenRef.current;
    const reusable = residentRuntime?.editor && !residentRuntime.editor.isDestroyed
      && residentRuntime.containerEl
      && (residentRuntime.owner === null || residentRuntime.owner === mountToken)
      ? residentRuntime
      : null;

    let editor: Editor;
    let createdEditor = false;
    let ownsResident = false;

    if (reusable) {
      retainResidentEditorRuntime(reusable);
      reusable.owner = mountToken;
      ownsResident = true;
      editor = reusable.editor as Editor;
      const reuseStartedAt = performance.now();
      // 换文档必须重载；同一篇文档也只在编辑器里的内容与缓冲区一致时才跳过，
      // 否则会漏掉「离开期间文件被外部改动」的那次更新。
      const needsContent = documentKey === undefined
        || loadedDocumentKeyRef.current !== documentKey
        || previousContent !== initialContent;
      if (needsContent) {
        isApplyingExternalContentRef.current = true;
        try {
          editor
            .chain()
            .setMeta(REPLACE_PROTECTED_COMMENTS_META, true)
            .setMeta('addToHistory', false)
            .setContent(initialContent, { contentType: 'markdown', emitUpdate: false })
            .run();
          normalizeTaskItemPlaceholders(editor, initialContent);
          resetEditorHistory(editor);
        } finally {
          isApplyingExternalContentRef.current = false;
        }
        loadedDocumentKeyRef.current = documentKey ?? null;
      }
      const reuseContainer = reusable.containerEl as HTMLDivElement;
      if (reuseContainer.parentNode !== mountElement) mountElement.appendChild(reuseContainer);
      editor.setEditable(editableRef.current, false);
      applyEditableDomAttributes(editor, editableRef.current);
      logEditorPerf('MarkdownEditor:reuse', reuseStartedAt, {
        contentChars: initialContent.length,
        reloaded: needsContent,
      });
    } else {
    const constructorStartedAt = performance.now();
    // 扩展集构建单独计时：定位 `new Editor` 大耗时分段（扩展/schema 构建 vs
    // marked 解析 + ProseMirror doc 构建）。
    const extensionsBuildStartedAt = performance.now();
    const editorExtensions = createMarkdownEditorExtensions({
      ownerPath: mountInputs.ownerPath,
      getAttachmentContext: getCurrentAttachmentContext,
      getImageContext: () => imageContextRef.current,
      getLinkContext: () => linkContextRef.current,
      // 常驻实例构造一次、服务多篇文档，所以这两项都走 ref/getter 现取。
      propertyTargetId: () => propertyTargetIdValueRef.current,
      onPropertyAreaHoverChange: (hovered) => propertyAreaHoverChangeRef.current?.(hovered),
      onViewSourceMode: () => viewSourceModeRef.current?.(),
      onOpenComponentPicker: (editor) => openComponentPickerRef.current?.(editor),
      transitionId: mountInputs.transitionId,
      getPlaceholder: () => resolvedPlaceholderRef.current,
    }, CodeBlockShiki);
    logEditorPerf('MarkdownEditor:extensions-build', extensionsBuildStartedAt, {
      contentChars: initialContent.length,
    });
    editor = new Editor({
      // 两步创建（不带 element 构造 + 显式 mount）：把 `new Editor` 的耗时
      // 拆成「markdown 解析 + PM doc 构建」与「DOM 渲染 + node views +
      // plugin views」两段。mount 与 tiptap 自动挂载路径完全等价。
      // 修复跨多块复制时多余空行：ProseMirror 默认在块间插入 `\n\n`，
      // 改成单个 `\n`，粘贴到纯文本目标时块间只保留一个换行。
      editorProps: {
        // Keep focus changes from triggering an early scroll. Enter has its
        // own one-line threshold and eight-line scroll below.
        scrollThreshold: { top: 0, right: 0, bottom: 0, left: 0 },
        scrollMargin: { top: 5, right: 5, bottom: 5, left: 5 },
        attributes: editableRef.current
          ? {}
          : {
              tabindex: '0',
              'aria-readonly': 'true',
            },
        clipboardTextSerializer(content, view) {
          return serializeTableSelection(content, view) ?? content.content.textBetween(0, content.content.size, '\n', '\n');
        },
        handleDOMEvents: {
          mousedown: (view, event) => {
            if (focusEmptyParagraphAfterMedia(view, event)) return true;
            return false;
          },
        },
        handleKeyDown: (view, event) => {
          if (isSlashMenuOpen(view)) return false;
          if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) {
            return false;
          }

          const { selection } = editor.state;
          if (!(selection instanceof TextSelection) || !selection.empty) return false;

          if ((event.key === 'ArrowUp' || event.key === 'ArrowLeft')
            && selection.from === getEditableBodyStart(editor).position + 1) {
            event.preventDefault();
            onFocusTitleRef.current?.();
            return true;
          }

          // Boundary navigation remains available in a read-only host. Only
          // mutations (such as promoting the first body line) require the
          // current editable state.
          if (!editableRef.current) return false;

          if (event.key === 'Enter') {
            const scroller = elementRef.current ? findScrollable(elementRef.current) : null;
            if (scroller) enterScrollRef.current?.schedule(view, scroller);
          }

          if (event.key === 'Backspace' && handleBackspaceAtBodyStart()) {
            event.preventDefault();
            return true;
          }

          return false;
        },
      },
      extensions: editorExtensions,
      content: initialContent,
      contentType: 'markdown',
      editable: editableRef.current,
      autofocus: !recoveryChannelRef.current?.read() && mountInputs.autoFocus ? 'end' : false,
      onUpdate: ({ transaction }) => {
        if (isApplyingExternalContentRef.current || !transaction.docChanged) return;
        localEditVersionRef.current += 1;
        // 走共享入口：复用实例后仍要落到当前挂载的脏标记与调度器上。
        markDirtyRef.current();
      },
      // onBlur 仍需要触发 onEditingFinished (最终化重命名等); toolbar 显隐
      // 不再依赖 focus, 去掉 onFocus 以避免无谓的 setState。
      onBlur: () => {
        flushNowRef.current();
        onEditingFinishedRef.current?.();
      },
    });
    logEditorPerf('MarkdownEditor:constructor', constructorStartedAt, {
      initialChars: initialContent.length,
    });
    // DOM 渲染段：node views + ProseMirror doc → DOM + plugin views（含 shiki init）。
    // 挂到一个游离容器上，实例常驻后每次只需把这个容器挪进新的挂载点。
    const domMountStartedAt = performance.now();
    const editorContainer = document.createElement('div');
    editorContainer.className = 'editor-document-body';
    mountElement.appendChild(editorContainer);
    editor.mount(editorContainer);
    logEditorPerf('MarkdownEditor:dom-mount', domMountStartedAt, {
      contentChars: initialContent.length,
    });
    createdEditor = true;
    if (residentRuntime && residentRuntime.owner === null) {
      residentRuntime.editor = editor;
      residentRuntime.containerEl = editorContainer;
      residentRuntime.owner = mountToken;
      loadedDocumentKeyRef.current = documentKey ?? null;
      ownsResident = true;
    }

    const placeholderNormalizationStartedAt = performance.now();
    normalizeTaskItemPlaceholders(editor, initialContent);
    logEditorPerf('MarkdownEditor:normalizeTaskPlaceholders', placeholderNormalizationStartedAt);
    }
    const documentScanStartedAt = performance.now();
    // Diagnostic only. A `descendants` walk here traverses the whole document
    // on every open (resident reuse included) to count code blocks for a log
    // line; reading the fences off the source string costs a fraction of it.
    const fenceCount = initialContent.match(/^[ \t]*(?:```|~~~)/gm)?.length ?? 0;
    const codeBlockCount = Math.ceil(fenceCount / 2);
    logEditorPerf('MarkdownEditor:documentScan', documentScanStartedAt, {
      docSize: editor.state.doc.content.size,
      codeBlockCount,
    });
    logEditorPerf('MarkdownEditor:create', mountStartedAt, {
      initialChars: initialContent.length,
      docSize: editor.state.doc.content.size,
      codeBlockCount,
      reused: !createdEditor,
    });

    editorMountInputsRef.current.onBeforeCreate?.(editor);
    // 复用实例时 `new Editor` 的 autofocus 选项不会再次生效，补齐一次。
    if (!createdEditor && mountInputs.autoFocus && !recoveryChannelRef.current?.read()) {
      editor.commands.focus('end');
    }
    editor.getMarkdown = () => serializeEditorMarkdown(editor, getCurrentDocumentPath());
    editorRef.current = editor;
    setEditorInstance(editor);
    const editorDom = editor.view.dom;
    const handleCompositionStart = () => {
      isComposingRef.current = true;
    };
    const handleCompositionEnd = () => {
      isComposingRef.current = false;
      if (pendingSerializeDirtyRef.current) {
        schedulePendingSerialization();
      }
      window.requestAnimationFrame(() => {
        window.setTimeout(() => {
          const pending = pendingExternalContentRef.current;
          if (!pending) return;
          pendingExternalContentRef.current = null;
          if (pending.localEditVersion !== localEditVersionRef.current) return;
          applyExternalContent(pending.content);
        }, 0);
      });
    };
    editorDom.addEventListener('compositionstart', handleCompositionStart);
    editorDom.addEventListener('compositionend', handleCompositionEnd);

    const detachLinkHoverTooltip = attachLinkHoverTooltip(
      editor,
      mountElement,
      () => linkContextRef.current,
    );

    const scrollEl = elementRef.current ? findScrollable(elementRef.current) : null;
    const handleScroll = () => {
      if (!scrollEl) return;
      viewRecoveryRef.current?.schedule();
      onEditorScrollRef.current?.(scrollEl.scrollTop);
    };
    if (scrollEl) scrollEl.addEventListener('scroll', handleScroll, { passive: true });

    return () => {
      enterScroll.cancel();
      if (enterScrollRef.current === enterScroll) enterScrollRef.current = null;
      viewRecoveryRef.current?.dispose();
      viewRecoveryRef.current = null;
      clearSerializeTimer();
      serializePendingChanges({ force: true });
      editorDom.removeEventListener('compositionstart', handleCompositionStart);
      editorDom.removeEventListener('compositionend', handleCompositionEnd);
      scrollEl?.removeEventListener('scroll', handleScroll);
      detachLinkHoverTooltip();
      editorRef.current = null;
      setEditorInstance(null);
      if (ownsResident && residentRuntime) {
        // 常驻：只把容器摘下来，等下一篇文档接管；宽限期过后才真正销毁。
        if (residentRuntime.owner === mountToken) residentRuntime.owner = null;
        releaseResidentEditorRuntime(residentRuntime);
      } else {
        editor.destroy();
      }
    };
  }, [
    applyExternalContent,
    findScrollable,
    getCurrentAttachmentOwnerPath,
    getCurrentAttachmentContext,
    handleBackspaceAtBodyStart,
    pendingSerializeDirtyRef, persistNormalizedContent,
    schedulePendingSerialization,
    serializePendingChanges,
    getCurrentDocumentPath,
    logEditorPerf,
  ]);

  // Recovery is an adapter to a live editor, not an editor lifecycle input.
  useLayoutEffect(() => {
    if (!editorInstance || editorInstance.isDestroyed) return;
    const scrollEl = elementRef.current ? findScrollable(elementRef.current) : null;
    const binding = attachEditorViewRecovery(editorInstance, recovery, scrollEl);
    viewRecoveryRef.current = binding;
    return () => {
      binding.dispose();
      if (viewRecoveryRef.current === binding) viewRecoveryRef.current = null;
    };
  }, [editorInstance, recovery, findScrollable]);

  useFirstVisibleFrameTrace(editorInstance, transitionId, editorMountRef);

  useEffect(() => {
    const editor = editorInstance;
    if (!editor || editor.isDestroyed || !editable) return;
    const context = getCurrentAttachmentContext();
    const notebookPath = context.rootPath;
    const documentPath = getCurrentDocumentPath();
    if (!notebookPath || !documentPath) return;

    return registerCustomComponentEditorTarget({
      notebookPath,
      documentPath,
      insert(component: NotebookCustomComponent) {
        if (editor.isDestroyed || !editor.isEditable) return false;
        const currentContext = getCurrentAttachmentContext();
        const currentDocumentPath = getCurrentDocumentPath();
        if (!currentContext.rootPath || !samePath(currentContext.rootPath, notebookPath)) return false;
        if (!currentDocumentPath || !samePath(currentDocumentPath, documentPath)) return false;
        return editor.chain().focus().insertCustomComponent(component).run();
      },
    });
  }, [editorInstance, editable, getCurrentAttachmentContext, getCurrentDocumentPath, ownerPath]);

  // 语言切换时，placeholder 回调会读取最新的 ref；dispatch 一条带
  // 'placeholder-update' meta 的空事务触发重新装饰。不能把回调改回字符串，
  // 否则视频/图片 NodeSelection 位于空段落边界时的抑制逻辑会丢失。
  // 不重建 Editor — 重建会让 view.dom 瞬间失效，extension 子树的 unmount
  // 路径里读 view.dom 会触发 "The editor view is not available"。
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) return;
    const placeholderExt = editor.extensionManager.extensions.find(
      (ext) => ext.name === 'placeholder',
    );
    if (!placeholderExt) return;
    editor.view.dispatch(
      editor.state.tr.setMeta('placeholder-update', true),
    );
  }, [resolvedPlaceholder]);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    if (editor && pendingSerializeDirtyRef.current) {
      serializePendingChanges({ force: true });
      return;
    }
    if (!editor || editor.isDestroyed || content === contentRef.current) {
      return;
    }

    const viewState = editor.view as typeof editor.view & { composing?: boolean };
    if (isComposingRef.current || viewState.composing) {
      pendingExternalContentRef.current = {
        content,
        localEditVersion: localEditVersionRef.current,
      };
      return;
    }

    pendingExternalContentRef.current = null;
    applyExternalContent(content);
  }, [content, applyExternalContent, pendingSerializeDirtyRef, serializePendingChanges]);

  useLayoutEffect(() => {
    if (editorRef.current) {
      if (editorRef.current.isEditable !== editable) {
        editorRef.current.view.dom.dispatchEvent(new Event('flowix:editor-flush-drafts'));
      }
      editorRef.current.setEditable(editable, false);
      const editorDom = editorRef.current.view.dom;
      editorDom.dispatchEvent(new Event('flowix:editor-editability-change'));
      if (editable) {
        editorDom.removeAttribute('tabindex');
        editorDom.removeAttribute('aria-readonly');
      } else {
        editorDom.setAttribute('tabindex', '0');
        editorDom.setAttribute('aria-readonly', 'true');
      }
    }
  }, [editable]);

  useEditorShortcutHandlers(editorRef, handleSearchPanelOpenChange);

  const editorContentChildren = (
    <>
      {editorInstance && <HeadingOutlineNavigation editor={editorInstance} />}
      {header}
      <div ref={editorMountRef} />
      {editorInstance && <DragContextMenu editor={editorInstance} />}
      {/* 两个漂浮菜单常驻挂载: 元素的显隐与定位由它们自己按编辑器状态决定,
       * 不靠滚动时卸载 (旧实现会因为 React 门户与 tiptap 的 DOM 归属错位,
       * 在 body 里留下没有内容的 .selection-bubble-menu 空壳)。 */}
      {editorInstance && (
        <>
          <TableAxisMenu editor={editorInstance} />
          <SelectionBubbleMenu editor={editorInstance} />
        </>
      )}
    </>
  );

  return (
    <div className={`markdown-editor ${className || ''}`}>
      {componentPickerRequest && (
        <CustomComponentPickerDialog
          open
          insertMode
          onOpenChange={(open) => {
            if (!open) setComponentPickerRequest(null);
          }}
          notebookPath={componentPickerRequest.notebookPath}
          onInsert={insertPickedComponent}
        />
      )}
      <SearchReplacePanel
        editor={editorRef.current}
        visible={isSearchPanelOpen}
        onClose={() => handleSearchPanelOpenChange(false)}
      />
      <OverlayScrollbar
        className="editor-content-frame"
        scrollerClassName="editor-content"
        scrollerRef={elementRef}
        onMouseDown={handleEditorSurfaceMouseDown}
      >
        {editorContentChildren}
      </OverlayScrollbar>
    </div>
  );
});
