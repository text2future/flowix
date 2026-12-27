/**
 * 全局常量定义
 *
 * 主题相关 (ThemeId / THEME_OPTIONS / 颜色 vars / sanitize) 已迁到 lib/theme,
 * 实际色板在 css/theme/*.css; 本文件保留非颜色 / 通用 / 偏好设置结构。
 */

import { DEFAULT_THEME_ID, type ThemeId } from '@/lib/theme';
import type { ShortcutOverrides } from '@/lib/shortcuts';
import { DEFAULT_APP_LANGUAGE, type AppLanguage, type Region } from '@/lib/i18n';
import type { AgentTypeKey } from '@/types/agent';

// UI 存储键名
export const STORAGE_KEYS = {
  CHAT: 'flowix-chat-storage',
  AGENT_SESSION: 'flowix-agent-session-storage',
  AGENT_DATA: 'flowix-agent-data-storage',
  PI_CLOUD_PUBLIC_CATALOG: 'flowix-pi-cloud-public-catalog',
  AGENT_CONVERSATIONS: 'flowix-agent-conversations',
  AGENT_MESSAGE_FONT: 'flowix-agent-message-font',
  SETTINGS: 'flowix-settings',
  TAG: 'flowix-tag',
  NOTE: 'flowix-note-storage',
  CUSTOM_FILTER: 'flowix-custom-filter-storage',
  BROWSER_COLUMN: 'flowix-browser-column-storage',
  WORKSPACE_RESTORE: 'flowix-workspace-restore-storage',
  HEADING_OUTLINE: 'flowix-heading-outline-storage',
} as const;

/* ============================================================
 * User Settings (镜像后端 ~/.flowix/preference.json 结构)
 * 字段与后端 PreferenceFile / *Config 一一对应, 改 nested 后:
 *   - settings.personalize.customInstruction
 *   - settings.format.fontFamily
 *   - settings.theme
 * 调用方传 updateSettings({ personalize: { customInstruction: 'x' } })
 * 由 hooks/useUserSettings.ts 里的 mergeSettings 合并。
 * ============================================================ */

export interface PersonalizeConfig {
  customInstruction: string;
  responseLength: string;
  preferredLanguage: string;
  selectedTags: string[];
}

export interface FormatConfig {
  /** 字体族 (CSS font-family stack) */
  fontFamily: string;
  fontId?: string;
  /** 字号 (px) */
  fontSize: number;
  /** 行间距 (unitless line-height) */
  lineHeight: number;
  /** 块基础间距 (行高倍数) */
  blockBaseSpacing: number;
  /** 正文段落首行缩进 (em)，只影响显示 */
  firstLineIndent: 0 | 2;
  /** 文档编辑区宽度 (px)；大于 1000 表示全宽 */
  documentWidth: number;
}

export type { PropertyFieldType, PropertyPresetOption, PropertyFieldConfig, PropertiesConfig } from './property-types';

export type MemoListView = 'detailed' | 'folders';

export interface AgentsConfig {
  enabledByType: Partial<Record<AgentTypeKey, boolean>>;
}

export interface ProductUpdatesConfig {
  enabled: boolean;
  lastCheckedAt: number;
}

export interface AiMemoryLocation {
  id: string;
  name: string;
  /** Notebook-relative folder path; nested paths use `/` separators. */
  path: string;
}

export const DEFAULT_AI_MEMORY_LOCATIONS: AiMemoryLocation[] = [
  { id: 'general', name: '通用记忆文档保存至', path: '' },
  { id: 'solution', name: '方案', path: '' },
  { id: 'workflow', name: '工作流', path: '' },
  { id: 'output', name: '输出产物', path: '' },
  { id: 'resources', name: '参考资料', path: '' },
  { id: 'temp', name: '临时文件', path: '' },
  { id: 'task', name: '任务记录', path: '' },
];

export function memorySubfolder(id: string, language: AppLanguage): string | undefined {
  const zh = language === 'zh-CN';
  switch (id) {
    case 'solution': return zh ? '方案' : 'Solutions';
    case 'workflow': return zh ? '工作流' : 'Workflows';
    case 'task': return zh ? '任务' : 'Tasks';
    default: return undefined;
  }
}

export interface UserSettings {
  personalize: PersonalizeConfig;
  format: FormatConfig;
  /** 主题 id, 顶层字段; 合法值与兜底逻辑见 lib/theme。 */
  theme: ThemeId;
  /** UI display language. Independent from personalize.preferredLanguage, which only guides AI replies. */
  language: AppLanguage;
  /**
   * 安装时基于系统语言/时区识别的地区 (mainland / overseas)。
   * 首次安装由 detectRegion() 写入并落盘, 后续尊重用户偏好 (虽然 UI
   * 未提供手动修改入口, 但字段已落到 preference.json, 跨设备 / 备份恢复
   * 时保持一致)。 与 `language` 同生命周期。
   */
  region: Region;
  /** Whether notes are shown as cards or in the notebook file tree. */
  memoListView: MemoListView;
  /** Whether newly created notes are automatically opened in the Browser Column. */
  autoOpenCreatedNotesInBrowser: boolean;
  /** Legacy notebook-root folder retained as a migration base for AI memory locations. */
  aiMemoryFolder: string;
  /** Named notebook-relative destinations for dated AI memory notes. */
  aiMemoryLocations: AiMemoryLocation[];
  /** User-provided personality guidance included in native Agent instructions. */
  aiPersonality: string;
  /** Maximum number of conversations shown in the notebook file tree. */
  recentAgentConversationsLimit: number;
  /**
   * 访问空间（文件树）是否展示点开头的隐藏文件夹。
   * 只影响列举显示，不影响索引 / watcher / 鉴权口径。
   */
  spaceShowHiddenFolders: boolean;
  /** 访问空间（文件树）是否展示 attachments / node_modules 等系统文件夹。 */
  spaceShowSystemFolders: boolean;
  /**
   * 快捷键用户覆盖层 — actionId → chord 字符串 (e.g. 'Mod+Shift+K')。
   * 只存与 ActionDefinition.defaultBinding 不同的部分, 缺省走默认。
   * 持久化到后端 ~/.flowix/preference.json 的 `shortcuts` 字段 (camelCase),
   * 后端 schema 见 backend/src/user_config.rs::PreferenceFile。
   */
  shortcuts: ShortcutOverrides;
  /** 用户主动配置过的自定义属性字段定义, 持久化到 preference.json。 */
  agents: AgentsConfig;
  productUpdates: ProductUpdatesConfig;
}

/**
 * 可选字体列表 - 与 menu-board.tsx 中 Font 下拉选项保持同步。
 * key 是 UI 标签, value 是写入 CSS 的 font-family stack。
 */
export type FontSource = 'bundled' | 'system' | 'downloadable';

export interface FontFamilyOption {
  id: string;
  label: string;
  value: string;
  source: FontSource;
}

export const INTER_FONT_STACK = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif";
export const NOTO_SERIF_SC_FONT_STACK = "'Noto Serif SC', 'Songti SC', 'SimSun', Georgia, serif";
export const LXGW_WENKAI_FONT_STACK = "'霞鹜文楷', 'LXGW WenKai', 'Nunito Sans', 'PingFang SC', sans-serif";

export const FONT_FAMILY_OPTIONS: FontFamilyOption[] = [
  {
    id: 'nunito-sans',
    label: 'Nunito Sans',
    value: "'Nunito Sans', 'Inter', -apple-system, 'Segoe UI', sans-serif, BlinkMacSystemFont",
    source: 'bundled',
  },
  {
    id: 'inter',
    label: 'Inter',
    value: INTER_FONT_STACK,
    source: 'bundled',
  },
  {
    id: 'noto-sans-sc',
    label: 'Noto Sans',
    value: "'Noto Sans SC', 'Nunito Sans', 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif",
    source: 'downloadable',
  },
  {
    id: 'noto-serif-sc',
    label: 'Noto Serif',
    value: NOTO_SERIF_SC_FONT_STACK,
    source: 'downloadable',
  },
  {
    id: 'lxgw-wenkai',
    label: '霞鹜文楷',
    value: LXGW_WENKAI_FONT_STACK,
    source: 'downloadable',
  },
  {
    id: 'pingfang-sc',
    label: 'PingFang SC',
    value: "'PingFang SC', 'Microsoft YaHei', sans-serif",
    source: 'system',
  },
  {
    id: 'microsoft-yahei',
    label: 'Microsoft YaHei',
    value: "'Microsoft YaHei', 'PingFang SC', sans-serif",
    source: 'system',
  },
  {
    id: 'system-ui',
    label: 'System UI',
    value: "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif",
    source: 'system',
  },
  {
    id: 'serif',
    label: 'Serif',
    value: "Georgia, 'Times New Roman', 'Songti SC', 'SimSun', serif",
    source: 'system',
  },
  {
    id: 'monospace',
    label: 'Monospace',
    value: "'JetBrains Mono', 'Anonymous Pro', 'Consolas', 'Menlo', monospace",
    source: 'system',
  },
];

/** 字号范围 (px) */
export const FONT_SIZE_MIN = 12;
export const FONT_SIZE_MAX = 24;
export const FONT_SIZE_STEP = 1;

/** 行间距范围 (unitless) */
export const LINE_HEIGHT_MIN = 1.0;
export const LINE_HEIGHT_MAX = 2.4;
export const LINE_HEIGHT_STEP = 0.05;

/** 块基础间距范围 (行高倍数) */
export const BLOCK_BASE_SPACING_MIN = 0;
export const BLOCK_BASE_SPACING_MAX = 1;
export const BLOCK_BASE_SPACING_STEP = 0.01;

/** 文档编辑区宽度 (px)；500–1000 为固定宽度，1050 为全宽档位 */
export const DOCUMENT_WIDTH_MIN = 500;
export const DOCUMENT_WIDTH_FULL_THRESHOLD = 1000;
export const DOCUMENT_WIDTH_MAX = DOCUMENT_WIDTH_FULL_THRESHOLD + 50;
export const DOCUMENT_WIDTH_STEP = 50;
export const DOCUMENT_WIDTH_DEFAULT = 800;

export const DEFAULT_USER_SETTINGS: UserSettings = {
  personalize: {
    customInstruction: '',
    // 字段值必须与 general.tsx 中 <SelectItem value=...> 的可选值一致,
    // 否则下拉显示空白。preferredLanguage 之前误写 'zh' 不会匹配任何选项。
    responseLength: 'standard',
    preferredLanguage: 'Simplified Chinese',
    selectedTags: [],
  },
  format: {
    fontFamily: FONT_FAMILY_OPTIONS[0].value,
    fontId: FONT_FAMILY_OPTIONS[0].id,
    fontSize: 16,
    lineHeight: 1.8,
    blockBaseSpacing: 0.36,
    firstLineIndent: 0,
    documentWidth: DOCUMENT_WIDTH_DEFAULT,
  },
  // 默认值收敛到 lib/theme/DEFAULT_THEME_ID — 改默认值改一处即可。
  theme: DEFAULT_THEME_ID,
  language: DEFAULT_APP_LANGUAGE,
  // loadInitial 阶段会被 detectRegion() 覆盖为真实值; 默认 'mainland'
  // 让大陆特性 (MiniMax / GLM 等) 在 SSR / IPC 还没回来时也可见。
  region: 'mainland',
  memoListView: 'folders',
  autoOpenCreatedNotesInBrowser: true,
  aiMemoryFolder: '',
  aiMemoryLocations: DEFAULT_AI_MEMORY_LOCATIONS,
  aiPersonality: '你是领域内的专家，面向有工程背景但非本领域专家的读者，用中文进行沟通交流',
  recentAgentConversationsLimit: 6,
  // 与文件树历史行为一致：所有磁盘上存在的文件夹都显示。
  spaceShowHiddenFolders: true,
  spaceShowSystemFolders: true,
  // 启动时无任何用户覆盖, 所有 action 走 ActionDefinition.defaultBinding。
  shortcuts: {},
  agents: {
    enabledByType: {},
  },
  productUpdates: {
    enabled: true,
    lastCheckedAt: 0,
  },
};

// ---------- Toast 视觉常量 ----------

/** 单条 toast 默认展示时长 (ms) */
export const TOAST_DURATION_MS = 1600;

/** Toast 阴影 (用于内联 box-shadow) */
export const TOAST_SHADOW =
  'var(--floating-shadow-toast)';
