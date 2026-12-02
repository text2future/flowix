import type { I18nKey } from '@/lib/i18n';

/**
 * Backend failure code → user-facing copy.
 *
 * Two shapes reach the frontend: `document_operations`-wrapped commands reject
 * with a string like `FILE_EXISTS: File exists`, while plain commands reject
 * with `{ code, message }`. Both are normalized here so callers never have to
 * know which one they got, and so a new backend code can never reach the screen
 * verbatim — an unmapped code returns `null` and the caller keeps its own
 * operation copy (see `describeError` / `friendlyErrorMessage`).
 *
 * Adding a code: map it here and add the matching `errorCode.*` key to
 * `messages.errors.zh-CN.ts` + `messages.errors.en-US.ts` in the same change.
 */
const CODE_MESSAGES: Record<string, I18nKey> = {
  FILE_EXISTS: 'errorCode.fileExists',
  EEXIST: 'errorCode.fileExists',

  FILE_NOT_FOUND: 'errorCode.fileNotFound',
  ENOENT: 'errorCode.fileNotFound',

  FILE_PERMISSION_DENIED: 'errorCode.permissionDenied',
  DOCUMENT_READ_PERMISSION_DENIED: 'errorCode.permissionDenied',
  PERMISSION_DENIED: 'errorCode.permissionDenied',
  EACCES: 'errorCode.permissionDenied',
  EPERM: 'errorCode.permissionDenied',

  ENOSPC: 'errors.friendly.storageFull',

  FILE_OPERATION_FAILED: 'errorCode.fileOperationFailed',

  INVALID_FILE_NAME: 'errorCode.invalidName',
  INVALID_NAME: 'errorCode.invalidName',

  INVALID_FILE_PATH: 'errorCode.invalidPath',
  INVALID_PATH: 'errorCode.invalidPath',
  PATH_INVALID_UTF8: 'errorCode.invalidPath',

  TARGET_NOT_DIRECTORY: 'errorCode.wrongFileType',
  SOURCE_NOT_REGULAR_FILE: 'errorCode.wrongFileType',
  SOURCE_NOT_DIRECTORY: 'errorCode.wrongFileType',

  INVALID_MOVE_TARGET: 'errorCode.invalidMoveTarget',
  INVALID_MOVE: 'errorCode.invalidMoveTarget',

  IMPORT_FOLDER_SCAN_FAILED: 'errorCode.folderScanFailed',
  IMPORT_FOLDER_TOO_LARGE: 'errorCode.folderTooLarge',
  IMPORT_FOLDER_TOO_MANY_FILES: 'errorCode.folderTooManyFiles',
  DOCUMENT_TOO_LARGE: 'errorCode.documentTooLarge',
  EXTERNAL_ACCESS_NOT_RETAINED: 'errorCode.accessNotRetained',

  NOTEBOOK_NOT_FOUND: 'errorCode.notebookMissing',
  NOTEBOOK_NOT_REGISTERED: 'errorCode.notebookMissing',
  INVALID_NOTEBOOK_ID: 'errorCode.notebookMissing',
  NOTEBOOK_ID_REQUIRED: 'errorCode.notebookMissing',

  PATH_ALREADY_REGISTERED: 'errorCode.notebookAlreadyRegistered',
  NOTEBOOK_ALREADY_REGISTERED: 'errorCode.notebookAlreadyRegistered',
  PATH_NOT_EMPTY: 'errorCode.pathNotEmpty',
  PATH_MISSING: 'errorCode.pathMissing',

  INDEX_WRITE_FAILED: 'errorCode.indexWriteFailed',
  NOTEBOOK_SETTINGS_CONFLICT: 'errorCode.notebookSettingsConflict',

  CLOUD_FILE_NOT_DOWNLOADED: 'errorCode.cloudFileNotDownloaded',
  CLOUD_PATH_SYMLINK: 'errorCode.cloudFileNotDownloaded',
  ATTACHMENT_FILE_TOO_LARGE: 'errorCode.attachmentTooLarge',
  ATTACHMENT_CONTENT_TOO_LARGE: 'errorCode.attachmentTooLarge',
  INVALID_IMAGES: 'errorCode.invalidImage',
  INVALID_FRONTMATTER: 'errorCode.invalidFrontmatter',
  FOLDER_DELETE_PARTIAL: 'errorCode.partialDelete',
};

const KNOWN_CODES = Object.keys(CODE_MESSAGES);

/** `CODE: detail` or `CODE detail`, after an optional `Error:` wrapper. */
const CODE_PREFIX = /^\s*(?:Error:\s*)?([A-Z][A-Z0-9_]{3,})\b/;

function normalizeCode(value: string): string {
  return value.trim().toUpperCase();
}

/**
 * The stable code behind a thrown value, if it carries one.
 *
 * Deliberately conservative: only the prefix or a known code counts, so a
 * message such as `Command open_document not found` never yields a "code".
 */
export function backendErrorCode(error: unknown): string | null {
  if (typeof error === 'string') return codeFromText(error);
  if (error instanceof Error) {
    const code = (error as Error & { code?: unknown }).code;
    if (typeof code === 'string' && code.trim()) return normalizeCode(code);
    return codeFromText(error.message);
  }
  if (error && typeof error === 'object') {
    const { code, message } = error as { code?: unknown; message?: unknown };
    if (typeof code === 'string' && code.trim()) return normalizeCode(code);
    if (typeof message === 'string') return codeFromText(message);
  }
  return null;
}

function codeFromText(text: string): string | null {
  const prefixed = CODE_PREFIX.exec(text)?.[1];
  if (prefixed) return normalizeCode(prefixed);
  // Codes also appear mid-string (e.g. `... failed: FILE_EXISTS: ...`).
  const embedded = KNOWN_CODES.find((code) => new RegExp(`\\b${code}\\b`).test(text));
  return embedded ?? null;
}

/**
 * Copy for the code behind `error`, or `null` when the code is unknown.
 * Unknown codes must fall back to the caller's operation copy, never to the
 * raw backend text.
 */
export function errorCodeMessageKey(error: unknown): I18nKey | null {
  const code = backendErrorCode(error);
  return code ? CODE_MESSAGES[code] ?? null : null;
}
