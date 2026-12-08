import { lazy, Suspense, useCallback } from 'react';
import { Node as TiptapNode, mergeAttributes, type Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { X } from 'lucide-react';
import { ArrowUpRightIcon, ArrowsLeftRightIcon } from '@phosphor-icons/react';
import { openSurfaceAtPosition } from '@features/workspace/public/open-surface-api';
import { useNoteStore } from '@features/memo/store/note-store';
import { useI18n } from '@/lib/i18n';
import { describeErrorNow } from '@/lib/error-copy';
import { canonicalDirectoryPath, canonicalPath } from '@/lib/path';
import { useCollectionReference } from '@features/collection/public/collection-reference-api';
import { toast } from '@/lib/toast';
import { Button } from '@shared/ui/button';
import { ReactPortalNodeView } from '@shared/lib/node-view-portal/react-portal-node-view';
import type { NodeViewPortalActions } from '@shared/lib/node-view-portal/store';
import { NotebookTreeResourceIcon } from '@features/memo/components/file-type-icon';
import {
  TABLE_REFERENCE_MARKER,
  TABLE_REFERENCE_VERSION,
  normalizeTableReferenceAttrs,
  tableReferenceMarkdownSpec,
  type TableReferenceAttrs,
} from './table-reference-markdown';

/**
 * The reference node is part of the editor schema, so it is always in the
 * editor bundle. Its table renderer is not: a note without table references
 * should never download the table document view, its field headers, or the
 * dataset menus.
 */
const TableDocumentView = lazy(() =>
  import('./table-document-view').then(module => ({ default: module.TableDocumentView })));

const EDITOR_EDITABILITY_CHANGE_EVENT = 'flowix:editor-editability-change';

/** 一帧内读到的几何快照。写样式阶段只消费它，不再回头量 DOM。 */
interface EditorLayoutSnapshot {
  breakout: boolean;
  paneClientWidth: number;
  leadingSpace: number;
  /** 需要写入 transform 的表头；块不在视口附近或没有表头时为 null。 */
  header: HTMLElement | null;
  headerTransform: string;
}

interface LayoutSyncTarget {
  collectLayoutSync(): EditorLayoutSnapshot | null;
  applyLayoutSync(snapshot: EditorLayoutSnapshot | null): void;
}

/**
 * 读写必须分两段、且跨块合并。
 *
 * 原实现每个 node view 在自己的 rAF 里「读 → 写 → 再读」，于是同帧内后一个
 * 块的读会撞在前一个块的写上，浏览器只能反复重排。文档里有几个表格引用就
 * 有几份这样的串行重排。改成：一帧内先让所有块把几何读完，再统一写。
 */
const pendingLayoutSyncs = new Set<LayoutSyncTarget>();
let layoutSyncFrame: number | null = null;

function requestLayoutSync(target: LayoutSyncTarget): void {
  pendingLayoutSyncs.add(target);
  if (layoutSyncFrame !== null) return;
  layoutSyncFrame = window.requestAnimationFrame(() => {
    layoutSyncFrame = null;
    const targets = [...pendingLayoutSyncs];
    pendingLayoutSyncs.clear();
    // 每个块单独兜错：合并到一帧之后，一个块的异常会连带同一帧里其他块
    // 全部失去同步（原实现各持一个 rAF，抛错只影响自己）。`undefined` 表示
    // 本块这一轮失败——跳过它，也不要把它当成「无快照」去清样式。
    const snapshots: Array<EditorLayoutSnapshot | null | undefined> = [];
    for (const item of targets) {
      try {
        snapshots.push(item.collectLayoutSync()); // 阶段一：只读
      } catch {
        snapshots.push(undefined);
      }
    }
    targets.forEach((item, index) => {
      const snapshot = snapshots[index];
      if (snapshot === undefined) return;
      try {
        item.applyLayoutSync(snapshot); // 阶段二：只写
      } catch {
        // 下一帧的滚动/resize 仍会重试。
      }
    });
  });
}

function releaseLayoutSync(target: LayoutSyncTarget): void {
  pendingLayoutSyncs.delete(target);
}

/** 渲染所需的不可变快照；attrs 按 node 实例缓存，保证浅比较有效。 */
interface TableReferenceSnapshot {
  attrs: TableReferenceAttrs;
  currentNotebookId: string | null;
  editable: boolean;
}

/** 除「移除 / 更换」外，这个块还要把视图切换与相对路径变化写回文档。 */
interface TableReferenceActions extends NodeViewPortalActions {
  viewChange(viewId: string): void;
  relativePathChange(relativePath: string): void;
}

/**
 * 表格引用的 NodeView。
 *
 * React 内容已经交给编辑器主树（portal），但**布局同步仍由这个实例自己持有**：
 * 它逐帧读 pane / 节点几何、写 CSS 变量与表头 transform，操作的是 ProseMirror
 * 的 DOM 几何，与 React 生命周期无关。两部分唯一的交界是 `this.dom`，所以
 * 迁移只换了「谁渲染、谁销毁」，读写分离那套代码原样保留。
 */
class TableReferenceNodeView extends ReactPortalNodeView<TableReferenceSnapshot, TableReferenceActions> {
  private editorPane: HTMLElement | null = null;
  private layoutObserver: ResizeObserver | null = null;
  private intersectionObserver: IntersectionObserver | null = null;
  /** 块是否在（放宽后的）视口附近。离屏时不必逐帧对齐表头。 */
  private intersecting = true;
  /** 上次真正写进 DOM 的值，用来跳过等值写入——等值写也会让样式失效。 */
  private appliedPaneWidth: string | null = null;
  private appliedLeadingSpace: string | null = null;
  private appliedHeaderTransform: string | null = null;
  private appliedHeaderElement: HTMLElement | null = null;
  private readonly handleEditabilityChange = () => this.publish();
  private readonly scheduleEditorLayoutSync = () => requestLayoutSync(this);

  constructor(node: ProseMirrorNode, editor: Editor, view: EditorView, getPos: () => number | undefined) {
    super({ node, editor, view, getPos, className: 'table-reference-node', dataType: 'table-reference' });
    this.view.dom.addEventListener(EDITOR_EDITABILITY_CHANGE_EVENT, this.handleEditabilityChange);
    this.publish();
    this.observeEditorLayout();
  }

  private observeEditorLayout() {
    const pane = this.view.dom.closest<HTMLElement>('.editor-content');
    if (!pane || this.view.dom.closest('.agent-conversation-surface') || typeof ResizeObserver === 'undefined') return;
    this.editorPane = pane;
    this.layoutObserver = new ResizeObserver(this.scheduleEditorLayoutSync);
    // The reference is a block-level child of the editor, so a pane or editor
    // resize always shows up as a resize of this node as well. Observing three
    // targets per reference multiplied the callbacks without adding coverage;
    // viewport resizes still arrive through the window listener below.
    this.layoutObserver.observe(this.dom);
    if (typeof IntersectionObserver !== 'undefined') {
      // 离屏的引用块不需要逐帧对齐表头：既省掉每帧 2 次矩形读取，也避免
      // 它们在同一帧里和可见块抢布局。margin 放宽到 60%，使进入视口前
      // 已经恢复同步，用户看不到一帧的错位。
      this.intersectionObserver = new IntersectionObserver((entries) => {
        const last = entries[entries.length - 1];
        if (!last) return;
        this.intersecting = last.isIntersecting;
        if (this.intersecting) requestLayoutSync(this);
      }, { root: pane, rootMargin: '60% 0px 60% 0px' });
      this.intersectionObserver.observe(this.dom);
    }
    pane.addEventListener('scroll', this.scheduleEditorLayoutSync, { passive: true });
    window.addEventListener('resize', this.scheduleEditorLayoutSync);
    requestLayoutSync(this);
  }

  /** 阶段一：只读几何，不写任何样式。 */
  collectLayoutSync(): EditorLayoutSnapshot | null {
    if (this.destroyed) return null;
    const pane = this.view.dom.closest<HTMLElement>('.editor-content');
    if (!pane || this.view.dom.closest('.agent-conversation-surface')) return null;
    if (pane.clientWidth <= 0) return null;
    const paneRect = pane.getBoundingClientRect();
    const nodeRect = this.dom.getBoundingClientRect();
    if (nodeRect.width <= 0) return null;
    const layoutScale = (pane.offsetWidth > 0 ? paneRect.width / pane.offsetWidth : 1) || 1;
    const breakout = this.dom.parentElement === this.view.dom;
    const leadingSpace = breakout
      ? Math.max(0, (nodeRect.left - paneRect.left) / layoutScale - pane.clientLeft)
      : 0;

    let header: HTMLElement | null = null;
    let headerTransform = '';
    if (this.intersecting) {
      header = this.dom.querySelector<HTMLElement>('.table-reference-node__content .multidimensional-table thead');
      const table = header?.closest('table');
      if (header && table) {
        // The horizontal overlay scroller is thead's nearest scroll container,
        // so native sticky cannot follow the editor's vertical scroll. Keep it
        // aligned with the editor viewport and stop at the table's lower edge.
        const paneTop = paneRect.top + pane.clientTop * layoutScale;
        const headerRect = header.getBoundingClientRect();
        const tableBottom = table.getBoundingClientRect().bottom;
        const stickyOffset = Math.min(
          Math.max(0, (paneTop - headerRect.top) / layoutScale),
          (tableBottom - paneTop - headerRect.height) / layoutScale,
        );
        headerTransform = Math.abs(stickyOffset) < 0.5 ? '' : `translateY(${stickyOffset}px)`;
      }
    }
    return { breakout, paneClientWidth: pane.clientWidth, leadingSpace, header, headerTransform };
  }

  /** 阶段二：只写样式，且只在值真正变化时写。 */
  applyLayoutSync(snapshot: EditorLayoutSnapshot | null): void {
    if (this.destroyed) return;
    if (!snapshot) {
      this.clearEditorLayout();
      return;
    }
    if (snapshot.breakout) {
      if (this.dom.dataset.tableReferenceBreakout !== 'true') {
        this.dom.dataset.tableReferenceBreakout = 'true';
      }
      // 这两个自定义属性只在宽度变化时才会变，滚动期间保持原值即可；
      // 每帧重写会让整块子树的样式失效。
      const width = `${snapshot.paneClientWidth}px`;
      if (this.appliedPaneWidth !== width) {
        this.dom.style.setProperty('--multidimensional-table-editor-pane-width', width);
        this.appliedPaneWidth = width;
      }
      const leading = `${snapshot.leadingSpace}px`;
      if (this.appliedLeadingSpace !== leading) {
        this.dom.style.setProperty('--multidimensional-table-editor-leading-space', leading);
        this.appliedLeadingSpace = leading;
      }
    } else {
      this.clearBreakout();
    }
    // snapshot.header 为 null 表示块离屏或没有表头：保留上一次的位移。
    if (snapshot.header) {
      const unchanged = this.appliedHeaderElement === snapshot.header
        && this.appliedHeaderTransform === snapshot.headerTransform;
      if (!unchanged) {
        snapshot.header.style.transform = snapshot.headerTransform;
        this.appliedHeaderElement = snapshot.header;
        this.appliedHeaderTransform = snapshot.headerTransform;
      }
    }
  }

  private clearBreakout() {
    if (this.dom.dataset.tableReferenceBreakout !== undefined) {
      delete this.dom.dataset.tableReferenceBreakout;
    }
    if (this.appliedPaneWidth !== null) {
      this.dom.style.removeProperty('--multidimensional-table-editor-pane-width');
      this.appliedPaneWidth = null;
    }
    if (this.appliedLeadingSpace !== null) {
      this.dom.style.removeProperty('--multidimensional-table-editor-leading-space');
      this.appliedLeadingSpace = null;
    }
  }

  private clearEditorLayout() {
    this.clearBreakout();
    if (this.appliedHeaderElement === null && this.appliedHeaderTransform === null) return;
    const header = this.appliedHeaderElement
      ?? this.dom.querySelector<HTMLElement>('.table-reference-node__content .multidimensional-table thead');
    header?.style.removeProperty('transform');
    this.appliedHeaderElement = null;
    this.appliedHeaderTransform = null;
  }

  protected snapshot(): TableReferenceSnapshot {
    return {
      attrs: this.normalizedAttrs(normalizeTableReferenceAttrs),
      currentNotebookId: this.editor.storage.attachmentLink?.getNotebookId?.() ?? null,
      editable: this.editor.isEditable,
    };
  }

  protected createActions(base: NodeViewPortalActions): TableReferenceActions {
    return {
      ...base,
      viewChange: (viewId) => this.patchAttrs({ viewId }),
      relativePathChange: (relativePath) => this.patchAttrs({ relativePath }),
    };
  }

  protected renderSurface(snapshot: TableReferenceSnapshot, actions: TableReferenceActions) {
    return <TableReferenceContent
      attrs={snapshot.attrs}
      currentNotebookId={snapshot.currentNotebookId}
      editable={snapshot.editable}
      onViewChange={actions.viewChange}
      onRelativePathChange={actions.relativePathChange}
      onReplace={actions.replace}
      onRemove={actions.remove}
    />;
  }

  protected replaceNode(anchor: HTMLElement) {
    const resolved = this.resolveNode();
    if (!resolved) return;
    const range = { from: resolved.pos, to: resolved.pos + resolved.node.nodeSize };
    // The picker is a separate feature surface; load it on demand.
    void import('./table-reference-picker').then(({ openTableReferencePicker }) => {
      if (this.destroyed || this.view.isDestroyed || !this.editor.isEditable) return;
      openTableReferencePicker(this.editor, range, { kind: 'button', element: anchor, align: 'right' });
    });
  }

  /** 节点换了就要重新量一次几何（layout sync 与前文无关，见文件头注释）。 */
  protected afterUpdate() {
    this.scheduleEditorLayoutSync();
  }

  protected onDestroy() {
    this.view.dom.removeEventListener(EDITOR_EDITABILITY_CHANGE_EVENT, this.handleEditabilityChange);
    this.layoutObserver?.disconnect();
    this.layoutObserver = null;
    this.intersectionObserver?.disconnect();
    this.intersectionObserver = null;
    this.editorPane?.removeEventListener('scroll', this.scheduleEditorLayoutSync);
    this.editorPane = null;
    window.removeEventListener('resize', this.scheduleEditorLayoutSync);
    releaseLayoutSync(this);
    this.clearEditorLayout();
  }
}

function TableReferenceContent({ attrs, currentNotebookId, editable, onViewChange, onRelativePathChange, onReplace, onRemove }: {
  attrs: TableReferenceAttrs;
  currentNotebookId: string | null;
  editable: boolean;
  onViewChange: (viewId: string) => void;
  onRelativePathChange: (relativePath: string) => void;
  onReplace: (anchor: HTMLElement) => void;
  onRemove: () => void;
}) {
  const notebook = useNoteStore((state) => state.notebooks.find((item) => item.id === attrs.notebookId));
  const external = !currentNotebookId || currentNotebookId !== attrs.notebookId;
  const reference = useCollectionReference(external ? undefined : notebook, attrs.collectionId, 'table');
  const fileIdentity = reference.fileIdentity;
  const filePath = fileIdentity?.path ?? null;
  const displayName = reference.item?.name ?? attrs.relativePath?.split('/').pop()?.replace(/\.(?:table|index)\.ya?ml$/i, '') ?? '多维表格';
  const unavailable = external || (!filePath && Boolean(reference.error));

  const handleFilePathChange = useCallback((nextFilePath: string) => {
    const rootPath = notebook ? canonicalDirectoryPath(notebook.path) : '';
    const normalizedNextPath = canonicalPath(nextFilePath);
    if (rootPath && normalizedNextPath.startsWith(`${rootPath}/`)) {
      onRelativePathChange(normalizedNextPath.slice(rootPath.length + 1));
      return;
    }
  }, [notebook, onRelativePathChange]);

  const openOriginal = useCallback(async () => {
    if (!notebook || !attrs.collectionId) return;
    try {
      await openSurfaceAtPosition({
        index: 0,
        target: { kind: 'collection-reference', notebookId: notebook.id, collectionId: attrs.collectionId, viewId: attrs.viewId, collectionKind: 'table' },
      });
    } catch (error) {
      toast.error(describeErrorNow(error, 'errors.friendly.openFailed'));
    }
  }, [attrs.collectionId, attrs.viewId, notebook]);

  return <section
    className={unavailable ? 'table-reference-node__surface table-reference-node__surface--unavailable my-3 overflow-hidden rounded-xl border border-[var(--border)] px-3 pb-3 pt-1.5' : 'table-reference-node__surface'}
    contentEditable={false}
    aria-label={`多维表格：${displayName}`}
  >
    {!attrs.notebookId || !attrs.collectionId
      ? <div className="table-reference-node__message">此多维表格引用信息不完整。</div>
      : external
          ? <>
            <div className="mb-1.5 flex items-center gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 pr-2" title={displayName}>
                <NotebookTreeResourceIcon path={attrs.relativePath ?? 'table.yaml'} collectionType="table" className="h-5 w-5 shrink-0" />
                <span className="min-w-0 truncate px-0.5 py-1 text-sm font-medium leading-none text-[var(--foreground)]">{displayName}</span>
              </div>
              <div className="flex shrink-0 items-center gap-0">
                <Button type="button" variant="ghost" size="sm" className="h-7 w-7 rounded-lg p-0 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]" aria-label="打开多维表格" tooltip="打开" disabled>
                  <ArrowUpRightIcon size={14} weight="bold" aria-hidden="true" />
                </Button>
                {editable && <Button type="button" variant="ghost" size="sm" tooltip="更换" aria-label="更换多维表格" onClick={(event) => onReplace(event.currentTarget)} className="h-7 w-7 rounded-lg p-0 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"><ArrowsLeftRightIcon size={14} weight="bold" aria-hidden="true" /></Button>}
                {editable && <button type="button" className="table-reference-node__remove" aria-label="移除多维表格引用" title="移除引用" onClick={onRemove}><X className="h-4 w-4" aria-hidden="true" /></button>}
              </div>
            </div>
            <div className="py-8 text-center text-sm text-[var(--muted-foreground)]"><TableReferenceErrorMessage error="" external /></div>
          </>
        : !notebook
          ? <div className="table-reference-node__message">找不到引用所在的笔记本。</div>
          : !filePath
          ? <>
            {reference.error && <div className="mb-1.5 flex items-center gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-1.5 pr-2" title={displayName}>
                <NotebookTreeResourceIcon path={attrs.relativePath ?? 'table.yaml'} collectionType="table" className="h-5 w-5 shrink-0" />
                <span className="min-w-0 truncate px-0.5 py-1 text-sm font-medium leading-none text-[var(--foreground)]">{displayName}</span>
              </div>
              <div className="flex shrink-0 items-center gap-0">
                <Button type="button" variant="ghost" size="sm" className="h-7 w-7 rounded-lg p-0 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]" aria-label="打开多维表格" tooltip="打开" disabled>
                  <ArrowUpRightIcon size={14} weight="bold" aria-hidden="true" />
                </Button>
                {editable && <Button type="button" variant="ghost" size="sm" tooltip="更换" aria-label="更换多维表格" onClick={(event) => onReplace(event.currentTarget)} className="h-7 w-7 rounded-lg p-0 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]"><ArrowsLeftRightIcon size={14} weight="bold" aria-hidden="true" /></Button>}
                {editable && <button type="button" className="table-reference-node__remove" aria-label="移除多维表格引用" title="移除引用" onClick={onRemove}><X className="h-4 w-4" aria-hidden="true" /></button>}
              </div>
            </div>}
            <div className={reference.error ? 'py-8 text-center text-sm text-[var(--muted-foreground)]' : 'table-reference-node__message'}>{reference.error ? <TableReferenceErrorMessage error={reference.error} /> : '正在定位多维表格…'}</div>
          </>
          : <div className="table-reference-node__content">
            <Suspense fallback={<div className="table-reference-node__message">正在加载多维表格…</div>}>
              <TableDocumentView
                key={attrs.collectionId}
                filePath={filePath}
                fileIdentity={fileIdentity}
                notebookPath={notebook.path}
                notebookId={notebook.id}
                embeddedInEditor
                expectedCollectionId={attrs.collectionId}
                initialViewId={attrs.viewId}
                editable={editable}
                onRemoveReference={onRemove}
                canCreateFields
                canCreateRecords={false}
                showAssociateNoteAction
                onActiveViewChange={onViewChange}
                onFilePathChange={handleFilePathChange}
                trailingActions={(datasetAction) =>
                  <div className="multidimensional-table__view-nav-actions">
                    {datasetAction}
                    <span role="separator" aria-orientation="vertical" className="multidimensional-table__view-nav-actions-separator" />
                    <Button type="button" variant="ghost" size="sm" className="h-7 w-7 rounded-lg p-0 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]" aria-label="打开多维表格" tooltip="打开" disabled={!filePath || !notebook} onClick={openOriginal}>
                      <ArrowUpRightIcon size={14} weight="bold" aria-hidden="true" />
                    </Button>
                    <Button type="button" variant="ghost" size="sm" className="h-7 w-7 rounded-lg p-0 text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]" aria-label="更换多维表格" tooltip="更换" disabled={!editable} onClick={(event) => onReplace(event.currentTarget)}>
                      <ArrowsLeftRightIcon size={14} weight="bold" aria-hidden="true" />
                    </Button>
                    <button type="button" className="table-reference-node__remove" aria-label="移除多维表格引用" title="移除引用" disabled={!editable} onClick={onRemove}>
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                }
              />
            </Suspense>
          </div>}
  </section>;
}

function TableReferenceErrorMessage({ error, external = false }: { error: string; external?: boolean }) {
  const { t } = useI18n();
  return <>{external ? t('collection.notInCurrentNotebook') : error === 'COLLECTION_NOT_FOUND' ? t('multidimensionalTable.collectionNotFound') : error}</>;
}

export const TableReference = TiptapNode.create({
  name: 'tableReference',
  group: 'block',
  atom: true,
  selectable: false,
  draggable: false,

  addAttributes() {
    return {
      notebookId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-notebook-id'),
        renderHTML: (attrs) => ({ 'data-notebook-id': attrs.notebookId ?? '' }),
      },
      relativePath: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-relative-path'),
        renderHTML: (attrs) => ({ 'data-relative-path': attrs.relativePath ?? '' }),
      },
      collectionId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-collection-id'),
        renderHTML: (attrs) => ({ 'data-collection-id': attrs.collectionId ?? '' }),
      },
      viewId: {
        default: null,
        parseHTML: (element) => element.getAttribute('data-view-id'),
        renderHTML: (attrs) => ({ 'data-view-id': attrs.viewId ?? '' }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-flowix-table-reference]' }];
  },

  renderHTML({ node, HTMLAttributes }) {
    const attrs = normalizeTableReferenceAttrs(node.attrs);
    return ['div', mergeAttributes(HTMLAttributes, {
      'data-flowix-table-reference': 'true',
      'data-notebook-id': attrs.notebookId ?? '',
      'data-relative-path': attrs.relativePath ?? '',
      'data-collection-id': attrs.collectionId ?? '',
      'data-view-id': attrs.viewId ?? '',
      contenteditable: 'false',
      class: 'table-reference-node',
    })];
  },

  addNodeView() {
    return ({ node, editor, view, getPos }) => new TableReferenceNodeView(
      node,
      editor,
      view,
      typeof getPos === 'function' ? getPos : () => undefined,
    );
  },

  ...tableReferenceMarkdownSpec,

  renderMarkdown(node) {
    const attrs = normalizeTableReferenceAttrs(node.attrs);
    return `<!-- ${TABLE_REFERENCE_MARKER} ${JSON.stringify({ version: TABLE_REFERENCE_VERSION, ...attrs })} -->\n`;
  },
});
