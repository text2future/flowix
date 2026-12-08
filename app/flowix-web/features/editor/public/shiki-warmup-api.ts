/**
 * Boot the syntax-highlighting worker while something else is already running.
 *
 * The worker spawn, the Oniguruma WASM instantiation and the theme registration
 * are a one-time cost that otherwise lands inside the first document open, right
 * after the editor is constructed and before the first paint. Callers with a
 * natural idle or overlap window (the lazy editor chunk resolving, startup
 * stage 3) should call this so that cost moves out of the open path.
 *
 * Idempotent: the worker is a module singleton and repeat calls are no-ops
 * until it crashes and is rebuilt.
 */
export { warmShikiWorker } from '../extensions/codeblock-shiki/shiki/shiki-worker-client';
