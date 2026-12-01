/**
 * 预设的跨文档操作：表格字段与预设绑定、改键后的笔记迁移、删除预设的波及面
 * 统计。
 *
 * 与 `preset-api.ts` 分开的原因：这些函数会读写**笔记与多维表格文档**，属于
 * 有副作用的重入口；只想渲染字段列表的地方不该被迫把文档读写拉进依赖图。
 */
export {
  bindTablePresetsFromSnapshot,
  countPresetTableReferences,
  deletePresetEverywhere,
  ensureTableFieldPreset,
  migrateNotePropertyKey,
  removeNoteProperty,
  updatePresetFromTable,
} from '../property-preset-service';

export type { PropertyKeyMigrationResult } from '../property-preset-service';
