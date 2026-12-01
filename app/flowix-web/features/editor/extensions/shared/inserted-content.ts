// 「这次事务到底插进来了什么」——判断新增内容的节点类型, 只看 step 的 slice,
// 成本与**插入量**成正比, 与文档大小无关。
//
// 用途: 有些插件只在「文档里首次出现某类节点」时需要动作 (旧版 fileAttachment
// 的迁移、受保护注释的存在性判断、表格缺宽的补测)。之前的写法是每次 docChanged
// 都 `doc.descendants` 扫全篇, 200KB 文档每键 1.2ms, 而这些节点在正常编辑里
// 根本不会凭空出现 —— 只可能由整篇替换 (装载/外部写入)、粘贴或拖放带进来。
//
// 注意: 判定「某类节点仍在文档里」不能只靠这个函数, 它的语义是「本次插入了」。
// 需要「文档里是否还有」时, 应当把它当作**廉价的否定前提**: 没有插入就没有新增。

import type { Transaction } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode, Slice } from '@tiptap/pm/model';

/** `step.slice` 只存在于替换类 step 上; 结构判断避免引入 prosemirror-transform 的类。 */
function stepSlice(step: unknown): Slice | null {
  const slice = (step as { slice?: Slice }).slice;
  return slice && typeof slice === 'object' && 'content' in slice ? slice : null;
}

/**
 * 事务中是否有任意一步插入了指定类型的节点 (含嵌套)。
 * `typeNames` 命中即返回, 不会扫完整篇插入内容。
 */
export function insertedContentHasNodeType(
  transaction: Transaction,
  typeNames: readonly string[],
): boolean {
  if (!typeNames.length) return false;
  const targets = new Set(typeNames);
  for (const step of transaction.steps) {
    const slice = stepSlice(step);
    if (!slice) continue;
    let found = false;
    const visit = (node: ProseMirrorNode): boolean => {
      if (targets.has(node.type.name)) {
        found = true;
        return false;
      }
      return true;
    };
    slice.content.forEach((node) => {
      if (found) return;
      // Fragment.forEach 只给到顶层节点, 而 Node.descendants 从子节点开始 ——
      // 顶层节点本身要单独判定, 否则「整块插入一张表」这种最该命中的情况反而漏掉。
      if (!visit(node)) return;
      node.descendants(visit);
    });
    if (found) return true;
  }
  return false;
}
