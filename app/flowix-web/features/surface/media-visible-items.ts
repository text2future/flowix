import type { DocumentPageItem } from '@platform/tauri/client';
import { canonicalPath } from '@/lib/path';
import { matchesMediaRuleFilter, mediaItemRelativePath } from './document-list-cards';

/**
 * 图墙「可见条目」的增量合并。
 *
 * 媒体库的条目来自两条**追加流**：媒体库索引里显式记录的 `linkedItems`
 * （每 8 条一批）和数据集分页的 `items`（每页 30 条）。旧实现每次追加都对着
 * 「已加载的全部条目」重跑过滤 + 去重 + 建 Map，滚到 20000 张时单次追页约
 * 100ms，而每滚一屏就触发一次 —— 于是越往下滚越卡。
 *
 * 这里把开销拆成两层：
 *   1. 单条条目的判定结果按「条目对象 + 筛选签名」缓存，追加一页只新算 30 条；
 *   2. 合并结果在「两条流都是纯追加」的前提上原地续写，追页只付出本页的代价。
 *
 * 去重语义必须与全量重算**逐项一致**：位置取首次出现，值取最后一次写入
 * （等价于 `new Map(pairs).values()`）。所以任何无法证明等价的场景一律退回
 * 全量重建：
 *   - 筛选条件 / 排除列表 / 笔记本路径变化；
 *   - 任一来源不是纯追加（刷新会重建条目对象，长度也可能变短）；
 *   - 数据集已经落地之后 `linkedItems` 才继续增长 —— linked 段必须始终排在
 *     数据集段之前，中途插入会改变顺序。
 *
 * 等价性由 media-visible-items.test.ts 里对参考实现的差分测试保证。
 */

export interface MediaVisibleFilter {
  notebookPath: string;
  /** 索引里显式排除的相对路径（已规范化 + 小写）。 */
  excludedPaths: ReadonlySet<string>;
  /** 视图层筛选（作用于两条流）。 */
  viewFilter?: Record<string, unknown> | null;
  /** 数据集层筛选（只作用于数据集流）。 */
  datasetFilter?: Record<string, unknown> | null;
}

export interface MediaVisibleSources {
  /** 媒体库索引记录解析出的条目，按批次追加。 */
  linked: readonly DocumentPageItem[];
  /** 数据集分页结果，按游标追加；`null` = 该库没有数据集。 */
  dataset: readonly DocumentPageItem[] | null;
}

/** 已消费到哪一段来源。用长度而非数组引用当游标：调用方原地 push 也能识别出新增。 */
interface ConsumedStream {
  readonly count: number;
  /** 已消费前缀的末位条目，用来识别「整体替换」（刷新）而不是追加。 */
  readonly last: DocumentPageItem | null;
}

export interface MediaVisibleState {
  signature: string;
  linked: ConsumedStream;
  dataset: ConsumedStream | null;
  /** 合并、去重后的可见条目。 */
  output: DocumentPageItem[];
  /** 去重键 → output 下标。 */
  positions: Map<string, number>;
}

const EMPTY: readonly DocumentPageItem[] = [];
const NOTHING_CONSUMED: ConsumedStream = { count: 0, last: null };

function consumedOf(items: readonly DocumentPageItem[]): ConsumedStream {
  return { count: items.length, last: items.length ? items[items.length - 1] : null };
}

// ── 筛选签名 ───────────────────────────────────────────────────────────────

/** Set 无法稳定序列化，用对象标识替代（排除列表本身已是 useMemo 结果）。 */
const setIdentities = new WeakMap<object, number>();
let nextSetIdentity = 1;
function identityOf(value: object): number {
  let identity = setIdentities.get(value);
  if (identity === undefined) {
    identity = nextSetIdentity++;
    setIdentities.set(value, identity);
  }
  return identity;
}

const filterSignatures = new WeakMap<object, string>();
function filterSignature(filter: Record<string, unknown> | null | undefined): string {
  if (!filter) return '';
  let signature = filterSignatures.get(filter);
  if (signature === undefined) {
    signature = JSON.stringify(filter);
    filterSignatures.set(filter, signature);
  }
  return signature;
}

function buildSignature(filter: MediaVisibleFilter): string {
  return [
    identityOf(filter.excludedPaths),
    filter.notebookPath,
    filterSignature(filter.viewFilter),
    filterSignature(filter.datasetFilter),
  ].join('\u0000');
}

// ── 单条条目判定 ───────────────────────────────────────────────────────────

interface Evaluation {
  /** 去重键：大小写敏感，与旧实现一致。 */
  key: string;
  keep: boolean;
}

type Role = 'linked' | 'dataset';
const evaluations: Record<Role, WeakMap<DocumentPageItem, { signature: string; result: Evaluation }>> = {
  linked: new WeakMap(),
  dataset: new WeakMap(),
};

/**
 * 相对路径只算一次（旧实现对每条要算 3 次，每次含 canonicalPath + 正则 + 大小写转换）。
 * 判定结果按条目对象缓存：追加一页时只有新条目会真正执行到这里。
 */
function evaluate(item: DocumentPageItem, filter: MediaVisibleFilter, signature: string, role: Role): Evaluation {
  const cache = evaluations[role];
  const cached = cache.get(item);
  if (cached && cached.signature === signature) return cached.result;
  const isMedia = item.resourceKind === 'image' || item.resourceKind === 'video';
  const relativePath = isMedia
    ? mediaItemRelativePath(item.fullPath, filter.notebookPath).toLocaleLowerCase()
    : '';
  const keep = isMedia
    && !filter.excludedPaths.has(relativePath)
    && matchesMediaRuleFilter(item, filter.notebookPath, filter.viewFilter)
    && (role === 'linked' || matchesMediaRuleFilter(item, filter.notebookPath, filter.datasetFilter));
  const result: Evaluation = { key: canonicalPath(item.fullPath), keep };
  cache.set(item, { signature, result });
  return result;
}

// ── 合并 ───────────────────────────────────────────────────────────────────

function isContinuation(consumed: ConsumedStream, next: readonly DocumentPageItem[]): boolean {
  if (next.length < consumed.count) return false;
  // 空流之上追加任何内容都等价于全量结果。
  if (consumed.count === 0) return true;
  return next[consumed.count - 1] === consumed.last;
}

function canExtend(
  state: MediaVisibleState | null,
  signature: string,
  linked: readonly DocumentPageItem[],
  dataset: readonly DocumentPageItem[] | null,
): state is MediaVisibleState {
  if (!state || state.signature !== signature) return false;
  if (!isContinuation(state.linked, linked)) return false;
  const datasetContinuation = dataset === null
    ? state.dataset === null
    : isContinuation(state.dataset ?? NOTHING_CONSUMED, dataset);
  if (!datasetContinuation) return false;
  // 数据集落地后 linked 段再增长会改变顺序（linked 段始终在前）。
  return !(linked.length > state.linked.count && (state.dataset?.count ?? 0) > 0);
}

function rebuild(sources: MediaVisibleSources, filter: MediaVisibleFilter, signature: string): MediaVisibleState {
  const output: DocumentPageItem[] = [];
  const positions = new Map<string, number>();
  const push = (item: DocumentPageItem, evaluation: Evaluation) => {
    if (!evaluation.keep) return;
    const position = positions.get(evaluation.key);
    // 首次出现决定位置，最后一次写入决定值 —— 与 Map 的插入顺序语义一致。
    if (position === undefined) {
      positions.set(evaluation.key, output.length);
      output.push(item);
    } else {
      output[position] = item;
    }
  };
  for (const item of sources.linked) push(item, evaluate(item, filter, signature, 'linked'));
  for (const item of sources.dataset ?? EMPTY) push(item, evaluate(item, filter, signature, 'dataset'));
  return {
    signature,
    linked: consumedOf(sources.linked),
    dataset: sources.dataset === null ? null : consumedOf(sources.dataset),
    output,
    positions,
  };
}

/**
 * 合并一次。返回值可以跨渲染复用；`output` 一旦返回就不再被改写，
 * 因此下游 `useMemo`（列分组、虚拟化窗口）不会看到内容与引用不一致的数组。
 */
export function mergeMediaVisibleItems(
  previous: MediaVisibleState | null,
  sources: MediaVisibleSources,
  filter: MediaVisibleFilter,
): MediaVisibleState {
  const signature = buildSignature(filter);
  const datasetItems = sources.dataset ?? EMPTY;
  if (!canExtend(previous, signature, sources.linked, sources.dataset)) {
    return rebuild(sources, filter, signature);
  }

  const consumedLinked = previous.linked.count;
  const consumedDataset = previous.dataset?.count ?? 0;
  const pending: Array<{ item: DocumentPageItem; key: string }> = [];
  const collect = (tail: readonly DocumentPageItem[], role: Role) => {
    for (const item of tail) {
      const evaluation = evaluate(item, filter, signature, role);
      if (evaluation.keep) pending.push({ item, key: evaluation.key });
    }
  };
  if (sources.linked.length > consumedLinked) collect(sources.linked.slice(consumedLinked), 'linked');
  if (datasetItems.length > consumedDataset) collect(datasetItems.slice(consumedDataset), 'dataset');

  const linked = consumedOf(sources.linked);
  const dataset = sources.dataset === null ? null : consumedOf(sources.dataset);
  if (pending.length === 0) {
    // 新增条目全被筛掉：只是游标前移，复用同一份 output 避免下游 memo 失效。
    return { signature, linked, dataset, output: previous.output, positions: previous.positions };
  }

  const output = previous.output.slice();
  const positions = new Map(previous.positions);
  for (const entry of pending) {
    const position = positions.get(entry.key);
    if (position === undefined) {
      positions.set(entry.key, output.length);
      output.push(entry.item);
    } else {
      output[position] = entry.item;
    }
  }
  return { signature, linked, dataset, output, positions };
}
