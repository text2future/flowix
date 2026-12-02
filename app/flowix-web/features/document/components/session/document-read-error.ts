import { translate } from '@/lib/i18n';
import { errorCodeMessageKey } from '@/lib/error-code-messages';
import { createLogger } from '@/lib/logger';

const logger = createLogger('document/read-error');

type AppLanguage = Parameters<typeof translate>[0];

export function isMissingDocumentError(error: unknown): boolean {
  const reason = error instanceof Error ? error.message : String(error);
  const normalized = reason.toLowerCase();
  // Deliberately narrow. A bare "not found" also matches transport failures
  // such as "Command open_document not found", which would show a live note as
  // deleted. The backend names a missing file explicitly.
  return normalized.includes('external document is unavailable')
    || normalized.includes('no such file')
    || normalized.includes('enoent');
}

/**
 * Map a raw backend string to something a reader can act on.
 *
 * The backend wording is the contract here, so the mappings are pinned down by
 * `document-read-error.test.ts` rather than by mounting the editor.
 */
export function readFailureMessage(error: unknown, language: AppLanguage): string {
  const reason = error instanceof Error ? error.message : String(error);
  const normalized = reason.toLowerCase();
  if (normalized.includes('recovery draft read timed out')) {
    return translate(language, 'document.load.recoveryTimeout');
  }
  if (normalized.includes('outside its authorized scope')) {
    return translate(language, 'document.load.scopeDenied');
  }
  // macOS refused the security-scoped bookmark: the file could be read once but
  // will never be restorable, so this is an access problem, not a raw IO error.
  if (normalized.includes('external_access_not_retained')
    || normalized.includes('failed to retain external document')) {
    return translate(language, 'document.load.accessNotRetained');
  }
  if (normalized.includes('document_read_permission_denied') || normalized.includes('permission denied')
    || normalized.includes('access is denied')) {
    return translate(language, 'document.load.permissionDenied');
  }
  if (isMissingDocumentError(error)) return translate(language, 'document.load.fileNotFound');
  if (normalized.includes('not a supported text file') || normalized.includes('is a directory')
    || normalized.includes('not a regular file') || normalized.includes('expected file')) {
    return translate(language, 'document.load.notTextFile');
  }
  // Any other code the backend named (DOCUMENT_TOO_LARGE …) beats the generic
  // fallback, but not the reader-specific copy above.
  const codeKey = errorCodeMessageKey(error);
  if (codeKey) return translate(language, codeKey);
  // Unrecognized failures keep the raw text in the log only: once the reason is
  // an English io string, showing it after "读取失败:" tells the reader nothing
  // and looks like a crash.
  logger.warn('unmapped document read failure', { error });
  return translate(language, 'document.load.failed');
}
