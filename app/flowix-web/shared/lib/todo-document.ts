import { useSyncExternalStore } from 'react';
import { stripFrontmatter } from '@/lib/export-utils';
import { canonicalPath } from '@/lib/path';

/** Task document filenames are stable keys, independent of their editable H1. */
export function todoIdFromPath(path: string): string | null {
  return /(?:^|\/)\.flowx\/todos\/([a-z0-9]{12})\.md$/.exec(path.replaceAll('\\', '/'))?.[1] ?? null;
}

const FRONTMATTER_BLOCK_RE = /^\uFEFF?(?:[ \t]*\r?\n)*---\r?\n([\s\S]*?)\r?\n?---(?:\r?\n|$)/;
// Top-level only: the nested flowix_property_types map repeats the key name.
const TITLE_PROPERTY_RE = /^任务名称[ \t]*:[ \t]*(.*?)[ \t]*$/m;

function parseYamlScalar(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value);
      return typeof parsed === 'string' && parsed.trim() ? parsed.trim() : null;
    } catch {
      return value.slice(1, -1).replace(/\\(["\\])/g, '$1').trim() || null;
    }
  }
  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'").trim() || null;
  }
  return value;
}

/**
 * A task document stores its task name in the `任务名称` frontmatter property
 * and keeps the Markdown body as the free-form note (empty by default). The
 * stable id filename is an implementation detail and must never be shown as
 * the document title. Older documents that still lead with `# 任务名` (or the
 * legacy `- [ ] 任务名` list line) remain readable until the backend migrates
 * them on sync.
 */
export function todoTitleFromDocument(content: string | null | undefined): string | null {
  if (!content) return null;
  const frontmatter = FRONTMATTER_BLOCK_RE.exec(content)?.[1];
  const property = frontmatter ? TITLE_PROPERTY_RE.exec(frontmatter)?.[1] : undefined;
  const title = property === undefined ? null : parseYamlScalar(property);
  if (title) return title;
  const body = stripFrontmatter(content).trimStart();
  if (!body) return null;
  const firstLine = (body.split(/\r?\n/, 1)[0] ?? '').trim();
  const prefix = ['# ', '- [ ] ', '- [x] ', '- [X] '].find((candidate) => firstLine.startsWith(candidate));
  const legacyTitle = prefix ? firstLine.slice(prefix.length).trim() : '';
  return legacyTitle || null;
}

/** Display titles of task documents, keyed by canonical document path. */
const taskTitlesByPath = new Map<string, string>();
const taskTitleListeners = new Set<() => void>();
let taskTitlesVersion = 0;

function notifyTaskTitleListeners() {
  taskTitlesVersion += 1;
  for (const listener of [...taskTitleListeners]) listener();
}

/** Publish the task name shown for one task document path. */
export function setTodoDocumentTitle(path: string, title: string | null | undefined): void {
  if (!todoIdFromPath(path)) return;
  const key = canonicalPath(path);
  const next = title?.trim() || null;
  if ((taskTitlesByPath.get(key) ?? null) === next) return;
  if (next) taskTitlesByPath.set(key, next);
  else taskTitlesByPath.delete(key);
  notifyTaskTitleListeners();
}

/** Known task name for a task document path; null when unknown or not a task document. */
export function getTodoDocumentTitle(path: string | null | undefined): string | null {
  if (!path || !todoIdFromPath(path)) return null;
  return taskTitlesByPath.get(canonicalPath(path)) ?? null;
}

export function subscribeTodoDocumentTitles(listener: () => void): () => void {
  taskTitleListeners.add(listener);
  return () => { taskTitleListeners.delete(listener); };
}

/** Listener for explicit title edits committed through the task API. */
const taskTitleEditListeners = new Set<(path: string) => void>();

/** Tells mounted task lists that a task title was edited in a document editor. */
export function publishTodoDocumentTitleEdited(path: string): void {
  if (!todoIdFromPath(path)) return;
  const key = canonicalPath(path);
  for (const listener of [...taskTitleEditListeners]) listener(key);
}

export function subscribeTodoDocumentTitleEdits(listener: (path: string) => void): () => void {
  taskTitleEditListeners.add(listener);
  return () => { taskTitleEditListeners.delete(listener); };
}

/** Subscribe to task-title changes so derived labels (breadcrumb, header) re-render. */
export function useTodoDocumentTitlesVersion(): number {
  return useSyncExternalStore(subscribeTodoDocumentTitles, () => taskTitlesVersion, () => 0);
}

/** Reactive task name for a task document path; null for other documents. */
export function useTodoDocumentTitle(path: string | null | undefined): string | null {
  const key = path && todoIdFromPath(path) ? canonicalPath(path) : null;
  return useSyncExternalStore(
    subscribeTodoDocumentTitles,
    () => (key ? taskTitlesByPath.get(key) ?? null : null),
    () => null,
  );
}
