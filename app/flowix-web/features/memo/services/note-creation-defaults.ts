import {
  LEGACY_NOTE_FILTER_PROPERTY_KEYS,
  NOTE_CREATED_AT_FIELD_ID,
  NOTE_PATH_FIELD_ID,
  NOTE_SIZE_FIELD_ID,
  NOTE_TITLE_FIELD_ID,
  NOTE_UPDATED_AT_FIELD_ID,
  type NoteFilterCondition,
} from '@features/collection/public/note-filter-api';
import { getPropertyPresets } from '@features/properties/public/preset-api';
import type { PropertyKind } from '@/lib/property-types';
import type { NoteColor } from '@/types/note-item';

/**
 * 新建笔记时“让笔记满足当前筛选”的默认值。
 *
 * 纯函数：只做条件 → 默认值的推导，不读写任何文档；IO 留在调用方
 * （`use-memo-list-creation-actions`），便于单独测试与复用。
 *
 * 只应用“空笔记一定满足”的规则：`equals` / `contains` 且带具体值的可写属性。
 * 排序类规则（`gt` / `lt`）与派生字段（标题、时间、路径、大小）无法保证，直接跳过。
 */

/** 由文件本身派生、不能写成 YAML 属性的规则目标。 */
const DERIVED_FIELDS = new Set<string>([
  NOTE_CREATED_AT_FIELD_ID,
  NOTE_UPDATED_AT_FIELD_ID,
  NOTE_PATH_FIELD_ID,
  NOTE_SIZE_FIELD_ID,
  NOTE_TITLE_FIELD_ID,
  'kind',
  'file_name',
  'path',
]);

/** 存储形态不是单一筛选值的属性类型，写入容易产生非法 frontmatter。 */
const UNWRITABLE_KINDS = new Set<PropertyKind>(['Note', 'Image']);

/** 颜色在存储上就是 `flowix_colors` 属性；注册表未就绪时也要按 Color 写入。 */
const NOTE_COLOR_PROPERTY_KEY = 'flowix_colors';

const KIND_BY_KEY: Readonly<Record<string, PropertyKind>> = {
  [NOTE_COLOR_PROPERTY_KEY]: 'Color',
};

/** 待办筛选下的种子条目：待办由正文 `- [ ] …` 派生，空文本不会被索引。 */
const TODO_SEED_TEXT = 'Todo item';

export interface CreationDefaults {
  /** 写入 frontmatter 的属性值。 */
  properties: Record<string, unknown>;
  /** 同时声明类型，避免编辑期按值猜类型。 */
  types: Record<string, PropertyKind>;
}

function coerceValue(kind: PropertyKind | undefined, value: string): unknown {
  switch (kind) {
    case 'Number':
    case 'Score': {
      const parsed = Number(value);
      if (kind === 'Score') return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1_000_000 ? parsed : undefined;
      return Number.isFinite(parsed) ? parsed : undefined;
    }
    case 'Boolean':
      return value.trim().toLowerCase() === 'true';
    case 'Color':
    case 'MultiSelect':
    case 'Tag':
      return [value];
    default:
      return value;
  }
}

/** 当前筛选里可应用到新笔记的属性默认值。 */
export function creationDefaultsFromCondition(
  condition: NoteFilterCondition | null | undefined,
): CreationDefaults {
  const defaults: CreationDefaults = { properties: {}, types: {} };
  const rules = condition?.property_conditions ?? [];
  if (!rules.length) return defaults;
  const presets = getPropertyPresets();
  for (const rule of rules) {
    const field = rule.field_id.trim();
    if (!field || DERIVED_FIELDS.has(field)) continue;
    if (rule.operator !== 'equals' && rule.operator !== 'contains') continue;
    const value = rule.value.trim();
    if (!value) continue;
    const preset = presets.find((item) => item.id === field || item.key === field);
    const key = preset?.key ?? LEGACY_NOTE_FILTER_PROPERTY_KEYS[field] ?? field;
    if (DERIVED_FIELDS.has(key)) continue;
    const kind = preset?.type ?? KIND_BY_KEY[key];
    if (kind && UNWRITABLE_KINDS.has(kind)) continue;
    const coerced = coerceValue(kind, value);
    if (coerced === undefined) continue;
    defaults.properties[key] = coerced;
    if (kind) defaults.types[key] = kind;
  }
  return defaults;
}

/** 颜色筛选本质是 `flowix_colors` 属性，转成一条属性规则与其他默认值同路写入。 */
export function conditionWithColor(
  condition: NoteFilterCondition | null | undefined,
  color: NoteColor | null,
): NoteFilterCondition | null {
  if (!color) return condition ?? null;
  return {
    ...(condition ?? {}),
    property_conditions: [
      ...(condition?.property_conditions ?? []),
      { field_id: NOTE_COLOR_PROPERTY_KEY, operator: 'equals', value: color },
    ],
  };
}

/** 在正文末尾追加一个空待办条目。 */
export function appendTodoSeed(content: string): string {
  const body = content.replace(/\s+$/, '');
  return `${body}${body ? '\n\n' : ''}- [ ] ${TODO_SEED_TEXT}\n`;
}
