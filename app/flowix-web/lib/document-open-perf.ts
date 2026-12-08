import { createLogger } from '@/lib/logger';
import { canonicalPath } from '@/lib/path';
import { perfMark } from '@/lib/perf-probe';
const logger = createLogger('lib/document-open-perf');
/** Observation-only timing trace for one document-open transaction. */

interface OpenDocumentTrace {
  startedAt: number;
  lastAt: number;
}

const traces = new Map<string, OpenDocumentTrace>();
/** path → journey trace key, consumed once the document store assigns a transitionId. */
const pendingJourneys = new Map<string, string>();
const TRACE_RETENTION_MS = 30_000;
let journeySequence = 0;

/**
 * Ordered log of every phase written, oldest first.
 *
 * `perfMark` only aggregates by name, so the probe can say how long a phase
 * took but never which phase preceded it. That is enough to find a slow phase
 * and not enough to explain one: a 334ms `container:initial-load-effect` delta
 * reads the same whether the time went into the resolver IPC, a React commit,
 * or an unrelated gap nobody instrumented. This buffer keeps the sequence so a
 * benchmark can replay one open as a real timeline instead of guessing from
 * per-phase percentiles.
 */
export interface OpenTraceTimelineEntry {
  at: number;
  transitionId: number | string;
  phase: string;
  /** Since the trace started (the click, when a journey was attached). */
  elapsedMs: number;
  /** Since the previous phase of the same trace. */
  deltaMs: number;
}

const TIMELINE_MAX_ENTRIES = 600;
const timeline: OpenTraceTimelineEntry[] = [];

function traceKey(id: number | string): string {
  return typeof id === 'string' ? id : `t:${id}`;
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * Filter phase meta down to what the probe can carry: `dump()` JSON-serializes
 * the detail and `summary()` renders it as a table, so only primitives are
 * kept, bounded in both width and length.
 *
 * This matters beyond tidiness. The console copy in `writeTrace` is
 * development-only, so in a packaged build the probe is the only channel — and
 * because meta was dropped here a `shiki:worker-error` sample reported how long
 * the failure took but never why it failed.
 */
const PROBE_DETAIL_MAX_KEYS = 8;
const PROBE_DETAIL_MAX_CHARS = 300;

function probeDetail(
  elapsedMs: number,
  id: number | string,
  meta?: Record<string, unknown>,
): Record<string, string | number | boolean | undefined> {
  const detail: Record<string, string | number | boolean | undefined> = {
    elapsedMs,
    transitionId: id,
  };
  if (!meta) return detail;
  let kept = 0;
  for (const [key, value] of Object.entries(meta)) {
    if (kept >= PROBE_DETAIL_MAX_KEYS) break;
    if (typeof value === 'string') {
      detail[key] = value.length > PROBE_DETAIL_MAX_CHARS
        ? `${value.slice(0, PROBE_DETAIL_MAX_CHARS)}…`
        : value;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      detail[key] = value;
    } else {
      continue;
    }
    kept += 1;
  }
  return detail;
}

function writeTrace(
  id: number | string,
  phase: string,
  trace: OpenDocumentTrace,
  meta?: Record<string, unknown>,
): void {
  const timestamp = now();
  const elapsedMs = round(timestamp - trace.startedAt);
  const deltaMs = round(timestamp - trace.lastAt);
  // `perfMark` below is the always-on channel that `__flowixPerf.dump()` reads.
  // The console copy is development-only: it costs an object allocation and a
  // synchronous console bridge on every open phase in packaged builds.
  if (import.meta.env.DEV) {
    logger.info('[perf:open-doc-trace]', {
      transitionId: id,
      phase,
      elapsedMs,
      deltaMs,
      ...meta,
    });
  }
  // The WebView console has no capture channel, so mirror every phase into the
  // always-on probe: `__flowixPerf.dump()` then carries a click-to-first-frame
  // timeline that can be pasted out of a packaged build.
  perfMark(`open-doc:${phase}`, deltaMs, probeDetail(elapsedMs, id, meta));
  trace.lastAt = timestamp;
  timeline.push({ at: timestamp, transitionId: id, phase, elapsedMs, deltaMs });
  if (timeline.length > TIMELINE_MAX_ENTRIES) timeline.shift();
}

/** Snapshot of the ordered phase log; see {@link OpenTraceTimelineEntry}. */
export function documentOpenTimeline(): OpenTraceTimelineEntry[] {
  return timeline.map((entry) => ({ ...entry }));
}

function retain(key: string, trace: OpenDocumentTrace, cleanup?: () => void): void {
  traces.set(key, trace);
  window.setTimeout(() => {
    if (traces.get(key) === trace) {
      traces.delete(key);
      cleanup?.();
    }
  }, TRACE_RETENTION_MS);
}

/**
 * Begin measuring from the user action (file-tree click, list row, search hit)
 * instead of from the document-store transition. Keyed by canonical path; the
 * earliest begin wins when several entry points fire for the same file.
 * The journey is consumed by attachDocumentOpenJourney when the store assigns
 * its transitionId, producing one continuous click → first-frame timeline.
 */
export function beginDocumentOpenJourney(
  path: string,
  meta?: Record<string, unknown>,
): void {
  const key = canonicalPath(path);
  if (pendingJourneys.has(key)) return;

  journeySequence += 1;
  const id = `journey:${journeySequence}`;
  const timestamp = now();
  const trace = { startedAt: timestamp, lastAt: timestamp };
  pendingJourneys.set(key, id);
  retain(id, trace, () => {
    if (pendingJourneys.get(key) === id) pendingJourneys.delete(key);
  });
  writeTrace(id, 'journey:begin', trace, { path, ...meta });
}

/** Add a mark to the pending journey for `path`; silently ignored when absent. */
export function markDocumentOpenJourney(
  path: string,
  phase: string,
  meta?: Record<string, unknown>,
): void {
  const id = pendingJourneys.get(canonicalPath(path));
  if (!id) return;
  const trace = traces.get(id);
  if (!trace) return;
  writeTrace(id, phase, trace, meta);
}

/**
 * Re-key the pending journey for `path` onto the store transition so the
 * click → first-frame trace continues under a single transitionId.
 * Returns true when a journey was found and attached.
 */
export function attachDocumentOpenJourney(
  transitionId: number,
  path: string | null,
): boolean {
  if (!path) return false;
  const key = canonicalPath(path);
  const journeyId = pendingJourneys.get(key);
  if (!journeyId) return false;
  pendingJourneys.delete(key);
  const trace = traces.get(journeyId);
  if (!trace) return false;
  traces.delete(journeyId);
  retain(traceKey(transitionId), trace);
  writeTrace(transitionId, 'journey:attach-to-transition', trace);
  return true;
}

export function startDocumentOpenTrace(
  transitionId: number | null | undefined,
  meta?: Record<string, unknown>,
): void {
  if (transitionId === null || transitionId === undefined) return;

  const key = traceKey(transitionId);
  // A journey attached in the same tick already owns this transition; keep its
  // earlier startedAt so elapsedMs spans the whole user action.
  if (traces.has(key)) return;

  const timestamp = now();
  const trace = { startedAt: timestamp, lastAt: timestamp };
  retain(key, trace);
  writeTrace(transitionId, 'navigation:start', trace, meta);
}

/**
 * Close one open journey: write the terminal phase and emit a single
 * `open-doc:journey-total` sample carrying the whole `journey:begin → phase`
 * elapsed time. Per-phase marks only sample their own delta, so without this
 * the click-to-first-frame total can only be reconstructed by hand from a dump
 * that has no p50/p95. With it, `__flowixPerf.summary()` answers the question
 * directly.
 */
export function finishDocumentOpenTrace(
  transitionId: number | null | undefined,
  phase: string,
  meta?: Record<string, unknown>,
): void {
  if (transitionId === null || transitionId === undefined) return;

  const trace = traces.get(traceKey(transitionId));
  if (!trace) {
    markDocumentOpenTrace(transitionId, phase, meta);
    return;
  }

  const totalMs = round(now() - trace.startedAt);
  writeTrace(transitionId, phase, trace, meta);
  perfMark('open-doc:journey-total', totalMs, { transitionId });
}

export function markDocumentOpenTrace(
  transitionId: number | null | undefined,
  phase: string,
  meta?: Record<string, unknown>,
): void {
  if (transitionId === null || transitionId === undefined) return;

  const trace = traces.get(traceKey(transitionId));
  if (!trace) {
    const timestamp = now();
    const fallback = { startedAt: timestamp, lastAt: timestamp };
    retain(traceKey(transitionId), fallback);
    writeTrace(transitionId, phase, fallback, { traceStartedLate: true, ...meta });
    return;
  }

  writeTrace(transitionId, phase, trace, meta);
}
