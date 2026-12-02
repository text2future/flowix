import { canonicalPath, findOwningRoot, notebookRelativeDirectoryPath, samePath } from '@/lib/path';
import { displayTitleFromFilename } from '@/lib/utils';

export interface FileBrowserBreadcrumbItem {
  label: string;
  path: string;
  type: 'folder' | 'file';
  /** Marks configured repository roots so folder popovers can show their icon. */
  isRepository?: boolean;
  /**
   * The trail is anchored on the file's own directory because no workspace root
   * owns it (a file opened from outside every notebook). The folder is real, but
   * it is not a file-tree destination: popovers must not open it.
   */
  detached?: boolean;
}

/** Add repository identity only to matching folder segments, never descendants. */
export function markRepositoryBreadcrumbItems(
  items: FileBrowserBreadcrumbItem[] | null,
  repositoryPaths: readonly string[],
): FileBrowserBreadcrumbItem[] | null {
  if (!items || repositoryPaths.length === 0) return items;
  return items.map((item) => item.type === 'folder'
    && repositoryPaths.some((repositoryPath) => samePath(item.path, repositoryPath))
    ? { ...item, isRepository: true }
    : item);
}

function trimTrailingSeparators(path: string): string {
  return path.replace(/[\\/]+$/, '');
}

function pathSegments(path: string): string[] {
  return canonicalPath(path).split('/').filter(Boolean);
}

/**
 * Build a compact path breadcrumb relative to the file-browser root.
 *
 * The root is intentionally represented by its last directory name, so an
 * absolute scope such as `/Users/rop/Desktop/vibe/flowix-main` starts with
 * `flowix-main` instead of exposing the whole host path.
 */
export function resolveFileBrowserBreadcrumbs(
  folderPath: string,
  activeFilePath: string | null,
): string[] {
  return resolveFileBrowserBreadcrumbItems(folderPath, activeFilePath).map((item) => item.label);
}

/**
 * Resolve breadcrumb labels together with their filesystem paths.
 *
 * Keeping the path on the item is important for folder popovers: labels alone
 * are ambiguous when a folder name appears more than once in a path, while
 * the clicked folder must become the tree's exact root.
 */
export function resolveFileBrowserBreadcrumbItems(
  folderPath: string,
  activeFilePath: string | null,
): FileBrowserBreadcrumbItem[] {
  const normalizedRoot = trimTrailingSeparators(canonicalPath(folderPath.trim()));
  const rootSegments = pathSegments(normalizedRoot);
  const rootLabel = rootSegments[rootSegments.length - 1] ?? (folderPath || '/');
  const rootItem: FileBrowserBreadcrumbItem = {
    label: rootLabel,
    path: normalizedRoot,
    type: 'folder',
  };
  if (!activeFilePath) return [rootItem];

  const normalizedFile = trimTrailingSeparators(canonicalPath(activeFilePath.trim()));
  if (!normalizedFile || normalizedFile === normalizedRoot) return [rootItem];

  const rootPrefix = normalizedRoot ? `${normalizedRoot}/` : '';
  const relativePath = normalizedFile.startsWith(rootPrefix)
    ? normalizedFile.slice(rootPrefix.length)
    : null;

  // The file tree should only select files below folderPath. Keep the
  // breadcrumb useful if an older/restored tab contains an out-of-scope path.
  if (relativePath === null) {
    return [rootItem, {
      label: pathSegments(normalizedFile).slice(-1)[0] ?? normalizedFile,
      path: normalizedFile,
      type: 'file',
    }];
  }

  let currentPath = normalizedRoot;
  const segments = pathSegments(relativePath);
  return [
    rootItem,
    ...segments.map((segment, index) => {
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      return {
        label: segment,
        path: currentPath,
        type: index === segments.length - 1 ? 'file' : 'folder',
      } satisfies FileBrowserBreadcrumbItem;
    }),
  ];
}

/** `.index.yaml` has no name of its own: the folder holding it IS the collection. */
const COLLECTION_INDEX_FILE = /^\.index\.ya?ml$/i;
/** Standalone collection files (`x.table.yaml` / `x.lib.yaml` / `x.workdocs.yaml`). */
const COLLECTION_FILE_SUFFIX = /\.(?:table|lib|workdocs)\.ya?ml$/i;

/** 集合文档的末段标签：集合名不是文件名，去掉集合后缀即可（`.workdocs` 也一样）。 */
function documentSegmentLabel(label: string): string {
  const stripped = COLLECTION_FILE_SUFFIX.test(label)
    ? label.replace(COLLECTION_FILE_SUFFIX, '')
    : displayTitleFromFilename(label);
  return stripped || label;
}

/**
 * Breadcrumb for a document header: identical path split as the file browser,
 * but the current file is labelled with the file tree's display rule, so
 * `AGENTS.md` reads `AGENTS` (notes, tables, indexes, HTML drop the suffix).
 *
 * Collections use the same rule, because the collection name is not a filename:
 * `.index.yaml` is nameless and its folder segment becomes the current document
 * (the folder is the collection), while `数据.table.yaml` reads `数据`. That is
 * what lets a collection header show the same path breadcrumb as a note.
 *
 * Only the trailing file segment is rewritten; folder segments keep their raw
 * names, and an unrenderable label falls back to the real filename so the header
 * never loses its identity.
 */
export function resolveDocumentBreadcrumbItems(
  folderPath: string,
  activeFilePath: string | null,
): FileBrowserBreadcrumbItem[] {
  const items = resolveFileBrowserBreadcrumbItems(folderPath, activeFilePath);
  const last = items[items.length - 1];
  // `.index.yaml` 只是集合的索引文件：末两段（文件夹 + 索引文件）合并成一段当前文档。
  if (items.length > 1 && last?.type === 'file' && COLLECTION_INDEX_FILE.test(last.label)) {
    const collectionFolder = items[items.length - 2]!;
    return [...items.slice(0, -2), { ...collectionFolder, type: 'file' }];
  }
  return items.map((item) => (
    item.type === 'file' ? { ...item, label: documentSegmentLabel(item.label) } : item
  ));
}

export interface DocumentBreadcrumbQuery {
  filePath: string | null | undefined;
  /** Candidate roots in priority order (target scope, external session, browser scope...). */
  scopeRoots?: readonly (string | null | undefined)[];
  /** Notebook roots for the ownership lookup; surfaces such as the file tree carry no scope. */
  notebookRoots?: readonly string[];
  /** Root of the tree the file was opened from; last resort, keeps a short relative trail. */
  treeRoot?: string | null;
}

/** A root only explains the file when the file really sits below it. */
function owningRoot(filePath: string, candidate: string | null | undefined): string | null {
  const root = candidate?.trim();
  if (!root) return null;
  return notebookRelativeDirectoryPath(root, filePath) ? root : null;
}

/**
 * Every segment of a path nothing owns, from the filesystem root down to the
 * file: `/Users/rop/Desktop/会议记录.md` reads `Users > rop > Desktop > 会议记录`.
 *
 * The absolute path is the honest answer here — the notebook the file does not
 * belong to used to be shown as its root. Nothing in this trail is a file-tree
 * destination, so each folder segment is `detached` and the header keeps it
 * display-only.
 */
function absolutePathTrail(filePath: string): FileBrowserBreadcrumbItem[] {
  const canonical = canonicalPath(filePath).replace(/\/+$/, '');
  const drive = /^[a-zA-Z]:/.exec(canonical)?.[0] ?? '';
  const body = drive ? canonical.slice(drive.length) : canonical;
  const rootPrefix = drive ? `${drive}/` : body.startsWith('/') ? '/' : '';
  const segments = body.split('/').filter(Boolean);

  let current = rootPrefix;
  const trail = segments.map((segment, index) => {
    current = current === '' ? segment : current.endsWith('/') ? `${current}${segment}` : `${current}/${segment}`;
    const isFile = index === segments.length - 1;
    return {
      path: current,
      type: isFile ? 'file' : 'folder',
      label: isFile ? documentSegmentLabel(segment) : segment,
      ...(isFile ? {} : { detached: true }),
    } satisfies FileBrowserBreadcrumbItem;
  });
  // Windows paths need the drive as their own first segment, or `Users` would
  // look like a directory on an unknown disk.
  return drive ? [{ label: drive, path: `${drive}/`, type: 'folder', detached: true }, ...trail] : trail;
}

/**
 * The one root-resolution chain for document headers, shared by both columns.
 *
 * Order matters: an explicit scope is authoritative, notebook ownership is the
 * fallback when the surface carries none (file tree / access space), and the
 * tree root only exists so the header never goes blank. Every candidate must
 * actually contain the file — the titlebar's target scope defaults to the
 * *selected* notebook, which explains nothing about a file outside it.
 *
 * Collections are not special-cased here any more: a collection document gets
 * the same path breadcrumb as a note (see `resolveDocumentBreadcrumbItems` for
 * how the collection name replaces the filename).
 *
 * A file no root owns (opened straight from the OS, outside every notebook)
 * still gets its full absolute path, marked `detached` so no folder popover
 * pretends a directory lives in the file tree. Markdown has no reported title,
 * so this trail is the only identity such a document gets in the header.
 */
export function resolveDocumentBreadcrumb(
  query: DocumentBreadcrumbQuery,
): FileBrowserBreadcrumbItem[] | null {
  const filePath = query.filePath?.trim();
  if (!filePath) return null;

  const explicitRoot = query.scopeRoots
    ?.map((root) => owningRoot(filePath, root))
    .find((root): root is string => root !== null) ?? null;
  const root = explicitRoot
    ?? findOwningRoot(filePath, query.notebookRoots ?? [])
    ?? owningRoot(filePath, query.treeRoot);
  if (root) return resolveDocumentBreadcrumbItems(root, filePath);

  return absolutePathTrail(filePath);
}
