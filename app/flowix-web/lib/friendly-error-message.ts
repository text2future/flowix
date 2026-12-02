import type { I18nKey, I18nParams } from '@/lib/i18n';
import { errorCodeMessageKey, backendErrorCode } from './error-code-messages';
import { errorMessage } from './error-message';

import { createLogger } from '@/lib/logger';
const logger = createLogger('lib/friendly-error-message');
type Translate = (key: I18nKey, params?: I18nParams) => string;

/** Keep diagnostics in logs and show only localized, actionable copy in the UI. */
export function friendlyErrorMessage(error: unknown, t: Translate, fallback: I18nKey): string {
  logger.warn('friendly message fallback', { fallback, error });
  // These operations may have committed before a later step failed
  if (['errors.friendly.tableCreateLink', 'errors.friendly.taskCreate', 'errors.friendly.mediaAdd',
    'errors.friendly.presetSync', 'errors.friendly.collectionPartial', 'errors.friendly.historyRestoredRefresh'].includes(fallback)) {
    return t(fallback);
  }
  // A code the backend named explicitly beats any wording heuristic.
  const codeKey = errorCodeMessageKey(error);
  if (codeKey) return t(codeKey);
  const message = errorMessage(error);
  const code = backendErrorCode(error) ?? '';
  const details = `${code} ${message}`;
  if (['errors.friendly.connectionTest', 'errors.friendly.modelsDiscover'].includes(fallback)
    && /\b(?:AUTH_FAILED|INVALID_API_KEY)\b|\b(?:HTTP|status|API error)\s*401\b|invalid api.?key|authentication failed/i.test(details)) {
    return t('errors.friendly.invalidKey');
  }
  if (/\b(?:ETIMEDOUT|TIMEOUT|TIMED_OUT)\b|\btimed? out\b/i.test(details)) {
    return t('errors.friendly.timeout');
  }
  if (/\bENOSPC\b|no space left on device|disk (?:is )?full|insufficient (?:disk )?space/i.test(details)) {
    return t('errors.friendly.storageFull');
  }
  if (/\b(?:RATE_LIMITED|BILLING_RATE_LIMITED|rate_limited)\b|\b(?:HTTP|status|cloud API error)\s*429\b/i.test(details)) {
    return t('errors.friendly.rateLimited');
  }
  if (/\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|NETWORK_ERROR)\b|failed to fetch|network request failed|error sending request|network is unreachable/i.test(details)) {
    return t('errors.friendly.network');
  }
  return t(fallback);
}

/**
 * The one outlet for "an operation failed, tell the reader".
 *
 * `fallback` is the operation's own copy ("重命名失败，请重试"); a backend code the
 * table knows replaces it with a more precise sentence. The raw error is logged
 * and never rendered — a new backend code must not become UI text on its own.
 *
 * Use this instead of `toast.error(error.message)`; `scripts/check-error-copy.mjs`
 * enforces that.
 */
export function describeError(
  error: unknown,
  t: Translate,
  fallback: I18nKey,
  params?: I18nParams,
): string {
  const codeKey = errorCodeMessageKey(error);
  if (codeKey) {
    logger.info('mapped backend error code', { code: backendErrorCode(error), fallback });
    return t(codeKey);
  }
  logger.warn('unmapped error, using operation copy', { fallback, error });
  return t(fallback, params);
}
