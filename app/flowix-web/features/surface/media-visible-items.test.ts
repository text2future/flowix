import { describe, expect, it } from 'vitest';
import type { DocumentPageItem } from '@platform/tauri/client';
import { canonicalPath } from '@/lib/path';
import { matchesMediaRuleFilter, mediaItemRelativePath } from './document-list-cards';
import { mergeMediaVisibleItems, type MediaVisibleFilter, type MediaVisibleState } from './media-visible-items';

/**
 * 参考实现 = 改动前 document-list-view.tsx 里的那段 useMemo，逐字保留。
 * 增量实现必须与它逐项一致（顺序 + 对象身份），否则就是可见的行为变化。
 */
function referenceMediaVisibleItems(
  linked: readonly DocumentPageItem[],
  dataset: readonly DocumentPageItem[] | null,
  filter: MediaVisibleFilter,
): DocumentPageItem[] {
  return Array.from(new Map([
    ...linked.filter((item) => !filter.excludedPaths.has(mediaItemRelativePath(item.fullPath, filter.notebookPath).toLocaleLowerCase())
      && matchesMediaRuleFilter(item, filter.notebookPath, filter.viewFilter)),
    ...(dataset ?? []).filter((item) => (
      (item.resourceKind === 'image' || item.resourceKind === 'video')
      && !filter.excludedPaths.has(mediaItemRelativePath(item.fullPath, filter.notebookPath).toLocaleLowerCase())
      && matchesMediaRuleFilter(item, filter.notebookPath, filter.datasetFilter)
      && matchesMediaRuleFilter(item, filter.notebookPath, filter.viewFilter)
    )),
  ].map((item) => [canonicalPath(item.fullPath), item] as const)).values());
}

function expectSameItems(actual: readonly DocumentPageItem[], expected: readonly DocumentPageItem[]) {
  expect(actual.map((item) => item.fullPath)).toEqual(expected.map((item) => item.fullPath));
  for (let index = 0; index < expected.length; index += 1) {
    // 值必须取「最后一次写入」的那个对象，不能是克隆或旧版本。
    expect(actual[index], `第 ${index} 项的取值来源不一致：${expected[index].fullPath}`).toBe(expected[index]);
  }
}

const notePath = '/notes';
const viewFilter = { all: [{ field: 'path', op: 'contains', value: 'media' }], any: [] };
const datasetFilter = { all: [{ field: 'kind', op: 'in', value: ['image', 'video'] }], any: [] };

let itemSerial = 0;
/** 每次调用都产出新对象，模拟真实链路里两条流各自构造条目。 */
function makeItem(relativePath: string, kind: DocumentPageItem['resourceKind'] = 'image'): DocumentPageItem {
  itemSerial += 1;
  return {
    fullPath: `${notePath}/${relativePath}`,
    name: relativePath.split('/').pop() ?? relativePath,
    resourceKind: kind,
    sizeBytes: itemSerial,
    modifiedMs: itemSerial,
    createdMs: itemSerial,
  };
}

function emptyState(): MediaVisibleState | null {
  return null;
}

describe('mergeMediaVisibleItems 与全量重算等价', () => {
  const excludedPaths = new Set(['media/hidden.png', 'media/draft/gone.png']);
  const filter: MediaVisibleFilter = { notebookPath: notePath, excludedPaths, viewFilter, datasetFilter };

  it('首次合并即全量重建，去重与筛选和参考实现一致', () => {
    const shared = 'media/shared.png';
    const linked = [
      makeItem('media/a.png'),
      makeItem(shared),
      makeItem('media/hidden.png'),
      makeItem('notes/photo.png'), // 不满足视图的 path 规则
    ];
    const dataset = [
      makeItem('media/a.png'),
      makeItem(shared), // 同时出现在两条流：位置取 linked，值取 dataset
      makeItem('media/b.mov', 'video'),
      makeItem('media/readme.txt', 'other'),
      makeItem('media/draft/gone.png'),
    ];
    const state = mergeMediaVisibleItems(emptyState(), { linked, dataset }, filter);

    expectSameItems(state.output, referenceMediaVisibleItems(linked, dataset, filter));
    expect(state.output.map((item) => item.name)).toEqual(['a.png', 'shared.png', 'b.mov']);
    // 同一个路径的两条记录里，最终留下的是数据集那条（后写覆盖）。
    expect(state.output[1]).toBe(dataset[1]);
  });

  it('数据集逐页追加时只做增量，结果与全量重算一致', () => {
    const linked = [makeItem('media/linked.png'), makeItem('media/shared.png')];
    const pages = Array.from({ length: 12 }, (_, page) => Array.from({ length: 30 }, (_, index) => makeItem(`media/p${page}-${index}.png`)));
    let state = mergeMediaVisibleItems(emptyState(), { linked, dataset: null }, filter);
    let dataset: DocumentPageItem[] = [];
    for (const page of pages) {
      dataset = [...dataset, ...page];
      state = mergeMediaVisibleItems(state, { linked, dataset }, filter);
      expectSameItems(state.output, referenceMediaVisibleItems(linked, dataset, filter));
    }
    expect(state.output).toHaveLength(2 + 12 * 30);
  });

  it('数据集落地后 linked 批次继续到达：退回重建，顺序仍是 linked 在前', () => {
    const firstPage = Array.from({ length: 30 }, (_, index) => makeItem(`media/p0-${index}.png`));
    let state = mergeMediaVisibleItems(emptyState(), { linked: [], dataset: firstPage }, filter);
    const linked: DocumentPageItem[] = [];
    for (let batch = 0; batch < 4; batch += 1) {
      linked.push(...Array.from({ length: 8 }, (_, index) => makeItem(`media/linked-${batch}-${index}.png`)));
      state = mergeMediaVisibleItems(state, { linked, dataset: firstPage }, filter);
      expectSameItems(state.output, referenceMediaVisibleItems(linked, firstPage, filter));
      expect(state.output.slice(0, linked.length).every((item) => item.name.startsWith('linked-'))).toBe(true);
    }
  });

  it('链接记录与数据集交错增长时逐轮一致（含跨流重复路径）', () => {
    const linkedPool = Array.from({ length: 40 }, (_, index) => makeItem(`media/photo-${index}.png`));
    // 数据集里有 15 条与链接记录同路径，但对象不同 —— 专门压去重的「后写覆盖」。
    const datasetPool = [
      ...Array.from({ length: 15 }, (_, index) => makeItem(`media/photo-${index}.png`)),
      ...Array.from({ length: 120 }, (_, index) => makeItem(`media/page-${index}.png`)),
    ];
    let linked: DocumentPageItem[] = [];
    let dataset: DocumentPageItem[] = [];
    let state: MediaVisibleState | null = null;
    let linkedCursor = 0;
    let datasetCursor = 0;
    let seed = 20261201;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    while (linkedCursor < linkedPool.length || datasetCursor < datasetPool.length) {
      const linkedStep = Math.round(random() * 8);
      if (linkedCursor < linkedPool.length && linkedStep > 0) {
        linked = [...linked, ...linkedPool.slice(linkedCursor, linkedCursor + linkedStep)];
        linkedCursor += linkedStep;
      }
      const datasetStep = Math.round(random() * 30);
      if (datasetCursor < datasetPool.length && datasetStep > 0) {
        dataset = [...dataset, ...datasetPool.slice(datasetCursor, datasetCursor + datasetStep)];
        datasetCursor += datasetStep;
      }
      state = mergeMediaVisibleItems(state, { linked, dataset }, filter);
      expectSameItems(state!.output, referenceMediaVisibleItems(linked, dataset, filter));
    }
    expect(state!.output).toHaveLength(40 + 120);
  });

  it('来源被整体替换（刷新）后不残留旧条目', () => {
    const first = Array.from({ length: 30 }, (_, index) => makeItem(`media/old-${index}.png`));
    const state = mergeMediaVisibleItems(emptyState(), { linked: [], dataset: first }, filter);
    const refreshed = Array.from({ length: 12 }, (_, index) => makeItem(`media/new-${index}.png`));
    const next = mergeMediaVisibleItems(state, { linked: [], dataset: refreshed }, filter);
    expectSameItems(next.output, referenceMediaVisibleItems([], refreshed, filter));
  });

  it('筛选条件变化后重新判定，不会沿用旧缓存', () => {
    const dataset = [makeItem('media/a.png'), makeItem('archive/b.png'), makeItem('media/c.png')];
    const state = mergeMediaVisibleItems(emptyState(), { linked: [], dataset }, filter);
    expect(state.output).toHaveLength(2);
    const archiveOnly: MediaVisibleFilter = {
      ...filter,
      viewFilter: { all: [{ field: 'path', op: 'contains', value: 'archive' }], any: [] },
    };
    const next = mergeMediaVisibleItems(state, { linked: [], dataset }, archiveOnly);
    expectSameItems(next.output, referenceMediaVisibleItems([], dataset, archiveOnly));
    expect(next.output.map((item) => item.name)).toEqual(['b.png']);
  });

  it('排除列表变化后重新判定', () => {
    const dataset = Array.from({ length: 5 }, (_, index) => makeItem(`media/x${index}.png`));
    const state = mergeMediaVisibleItems(emptyState(), { linked: [], dataset }, filter);
    const wider: MediaVisibleFilter = { ...filter, excludedPaths: new Set(['media/x1.png', 'media/x3.png']) };
    const next = mergeMediaVisibleItems(state, { linked: [], dataset }, wider);
    expectSameItems(next.output, referenceMediaVisibleItems([], dataset, wider));
    expect(next.output).toHaveLength(3);
  });

  it('没有新增条目时复用同一个数组引用，避免下游 memo 失效', () => {
    const dataset = [makeItem('media/a.png')];
    const state = mergeMediaVisibleItems(emptyState(), { linked: [], dataset }, filter);
    const again = mergeMediaVisibleItems(state, { linked: [], dataset }, filter);
    expect(again.output).toBe(state.output);
    // 新增条目全被筛掉：只前移来源游标，输出引用保持不变。
    const filteredOut = [...dataset, makeItem('media/hidden.png')];
    const skipped = mergeMediaVisibleItems(state, { linked: [], dataset: filteredOut }, filter);
    expect(skipped.output).toBe(state.output);
    expect(skipped.dataset?.count).toBe(filteredOut.length);
  });
});

describe('mergeMediaVisibleItems 追页开销', () => {
  it('20000 条之后追一页不再随总量线性增长', () => {
    const excludedPaths = new Set<string>();
    const filter: MediaVisibleFilter = { notebookPath: notePath, excludedPaths, viewFilter, datasetFilter };
    let dataset: DocumentPageItem[] = [];
    let state = mergeMediaVisibleItems(emptyState(), { linked: [], dataset: null }, filter);
    const startedAt = performance.now();
    for (let page = 0; page < 667; page += 1) {
      dataset = [...dataset, ...Array.from({ length: 30 }, (_, index) => makeItem(`media/p${page}-${index}.png`))];
      state = mergeMediaVisibleItems(state, { linked: [], dataset }, filter);
    }
    const incremental = performance.now() - startedAt;
    expect(state.output).toHaveLength(667 * 30);

    // 同一份数据的全量重算，作为机器无关的基准线（旧实现每次追页都要付这个代价）。
    const referenceStartedAt = performance.now();
    const expected = referenceMediaVisibleItems([], dataset, filter);
    const referenceCost = performance.now() - referenceStartedAt;
    expectSameItems(state.output, expected);

    const total = incremental / 667;
    // 单页增量应显著低于一次全量重算；阈值放松到 1/4 且至少 5ms，避免 CI 抖动误判。
    expect(total).toBeLessThan(Math.max(5, referenceCost / 4));
  });
});
