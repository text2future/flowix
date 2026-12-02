import { DEFAULT_APP_LANGUAGE, getMessages, sanitizeAppLanguage, type AppLanguage, type I18nKey } from '@/lib/i18n/locales';
import { errorCodeMessageKey } from './error-code-messages';

/**
 * User-facing error copy for modules that have no `t` (plain functions, stores,
 * services outside React). The language is kept in sync by `I18nProvider`, so
 * these call sites still follow the interface language instead of hardcoding
 * one.
 *
 * Prefer `describeError(error, t, fallback)` where a translator is in scope;
 * this module exists so "no hook here" never becomes a reason to render the raw
 * backend string.
 *
 * Reads the message table directly (rather than `translate`) so it stays free
 * of a circular import with the provider that feeds it the language.
 */
let currentLanguage: AppLanguage = DEFAULT_APP_LANGUAGE;

export function setErrorCopyLanguage(language: AppLanguage): void {
  currentLanguage = sanitizeAppLanguage(language);
}

export function currentErrorCopyLanguage(): AppLanguage {
  return currentLanguage;
}

export function describeErrorNow(error: unknown, fallback: I18nKey): string {
  const key = errorCodeMessageKey(error) ?? fallback;
  return getMessages(currentLanguage)[key] ?? getMessages(DEFAULT_APP_LANGUAGE)[key];
}
