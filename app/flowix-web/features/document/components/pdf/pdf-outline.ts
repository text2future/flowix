/** PDF 目录的纯数据结构：解析在组件里做，这里只负责「树 → 可渲染行」。 */

export interface PdfOutlineTree {
  title: string;
  /** 0 基页码；目录项没有可解析目标时为 null（仍显示，但不可跳转）。 */
  pageIndex: number | null;
  children: readonly PdfOutlineTree[];
}

export interface PdfOutlineRow {
  id: string;
  title: string;
  pageIndex: number | null;
  depth: number;
}

/**
 * 深度优先展开成扁平列表，顺序与阅读顺序一致。
 * `id` 由路径生成，React key 不需要依赖标题唯一性；空标题交给调用方补文案。
 */
export function flattenPdfOutline(
  nodes: readonly PdfOutlineTree[],
  depth = 0,
  path = 'root',
  rows: PdfOutlineRow[] = [],
): PdfOutlineRow[] {
  nodes.forEach((node, index) => {
    const id = `${path}-${index}`;
    rows.push({ id, title: node.title.trim(), pageIndex: node.pageIndex, depth });
    if (node.children.length) flattenPdfOutline(node.children, depth + 1, id, rows);
  });
  return rows;
}
