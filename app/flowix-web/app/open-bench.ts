/**
 * Dev-only document-open benchmark.
 *
 * Why this exists: the click → first-frame chain has full instrumentation
 * (`open-doc:*` in `lib/document-open-perf.ts`), but the samples only live in
 * memory, so every "how fast is opening now" question needs someone to click
 * through a real client. This drives the same public navigation entry point a
 * file-tree click uses, reads the app's own `open-doc:journey-total` samples,
 * and posts the report to the Vite dev server (`vite.config.ts` writes it under
 * `.build/open-bench/`). Nothing here runs in a production build.
 *
 * Control flow is a polled config file rather than a URL flag: the dev client is
 * already running, and writing `public/__open-bench.json` with a fresh `runId`
 * is enough to trigger one run without restarting it.
 */

import { getWorkspaceDocumentState } from '@features/document/public/workspace-api';
import { getWorkspaceMemoState, type Notebook } from '@features/memo/public/workspace-api';
import { openSurfaceAtPosition } from '@features/workspace/public/open-surface-api';
import { canonicalPath } from '@/lib/path';
import { documentOpenTimeline } from '@/lib/document-open-perf';
import { perfReset, perfSamples, perfSummary } from '@/lib/perf-probe';
import { isWorkspaceInteractive, useWorkspaceStartupStore } from '@/lib/store/workspace-startup-store';

interface BenchBucket {
  label: string;
  /** Opened between measurements so every measured open is a real switch. */
  anchor: string;
  paths: string[];
  rounds: number;
}

interface BenchConfig {
  runId: string;
  /** `false` disables the prefetch under test so both runs use identical clicks. */
  prefetch?: boolean;
  /**
   * Alternates the prefetch on/off between rounds instead of between runs.
   * Run-to-run drift in a long-lived client (worker restarts, surface churn)
   * is far larger than the effect being measured, so the only comparable
   * numbers come from adjacent opens.
   */
  interleave?: boolean;
  buckets: BenchBucket[];
}

interface BenchSample {
  path: string;
  ms: number | null;
  prefetch?: boolean;
  /** Ordered phases observed for this open; `p` = phase, `d` = delta, `e` = elapsed. */
  timeline?: { p: string; d: number; e: number }[];
  /** Length of the frame that painted the commit, and the tree it painted. */
  frameIntervalMs?: number;
  domNodes?: number;
  /** Geometry of the rendered document, sampled right after the first frame. */
  layout?: Record<string, number> | null;
  /**
   * Whether the window was focused while this open was measured. A background
   * WebView throttles timers and stops rAF, which stretches every scheduler-
   * bound phase; without this flag a throttled run reads as a slow render.
   */
  focused?: boolean;
  visibility?: DocumentVisibilityState;
}

const CONFIG_URL = '/__open-bench.json';
const REPORT_URL = '/__open-bench-report';
const JOURNEY_SAMPLE = 'open-doc:journey-total';
const PREFETCH_START = 'open-doc:prefetch-start';
const PREFETCH_SAVED = 'open-doc:prefetch-saved';
const SAMPLE_TIMEOUT_MS = 6_000;
const OPEN_TIMEOUT_MS = 8_000;
const POLL_INTERVAL_MS = 700;

type NoPrefetchFlag = { __flowixNoPrefetch?: boolean };

/** Same rule `resolve_markdown_location` uses: the longest registered root wins. */
function notebookFor(path: string): Notebook | null {
  const target = canonicalPath(path);
  let best: Notebook | null = null;
  let bestLength = -1;
  for (const notebook of getWorkspaceMemoState().notebooks) {
    const root = canonicalPath(notebook.path).replace(/\/+$/, '');
    if (!target.startsWith(`${root}/`)) continue;
    if (root.length <= bestLength) continue;
    best = notebook;
    bestLength = root.length;
  }
  return best;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => window.requestAnimationFrame(() => resolve()));
}

async function openPath(path: string): Promise<void> {
  const notebook = notebookFor(path);
  if (!notebook) throw new Error(`open-bench: no notebook owns ${path}`);
  // A navigation that never settles wedges the entire run, because the poller
  // is single-flight: one hung open silently swallows every later config and
  // the failure looks exactly like "the benchmark never started". Time it out
  // so the run reports the hang instead of stalling on it.
  await Promise.race([
    openSurfaceAtPosition({
      index: 0,
      source: 'notebook-tree',
      target: {
        kind: 'external',
        path,
        scopePath: notebook.path,
        transitionId: null,
      },
    }),
    sleep(OPEN_TIMEOUT_MS).then(() => {
      throw new Error(`open-bench: open timed out after ${OPEN_TIMEOUT_MS}ms for ${path}`);
    }),
  ]);
}

/**
 * Rendered geometry of the document, read right after its first frame.
 *
 * This is what separates a real `content-visibility` win from a no-op: skipping
 * layout for offscreen blocks makes the frame cheap but changes the rendered
 * height, and a collapsed height is exactly the scroll-position defect that
 * would make the optimization unusable.
 */
function layoutSnapshot(): Record<string, number> | null {
  const editor = document.querySelector('.markdown-editor .ProseMirror') as HTMLElement | null;
  if (!editor) return null;
  return {
    height: Math.round(editor.getBoundingClientRect().height),
    scrollHeight: Math.round(editor.scrollHeight),
    offsetHeight: Math.round(editor.offsetHeight),
  };
}

/** Frame detail of the most recent open, read off the always-on probe. */
function lastFrameDetail(): { frameIntervalMs?: number; domNodes?: number } {
  const row = perfSummary().find((entry) => entry.name === 'open-doc:editor:first-visible-frame');
  const detail = row?.lastDetail;
  const frameIntervalMs = detail?.frameIntervalMs;
  const domNodes = detail?.domNodes;
  return {
    ...(typeof frameIntervalMs === 'number' ? { frameIntervalMs } : {}),
    ...(typeof domNodes === 'number' ? { domNodes } : {}),
  };
}

/**
 * Wait for the app to emit one more click → first-frame sample. The value comes
 * from the app's own trace, so it is exact; only the detection is polled.
 */
async function waitForJourneySample(seen: number): Promise<number | null> {
  const deadline = performance.now() + SAMPLE_TIMEOUT_MS;
  while (performance.now() < deadline) {
    const samples = perfSamples(JOURNEY_SAMPLE);
    if (samples.length > seen) return samples[samples.length - 1];
    await sleep(POLL_INTERVAL_MS / 4);
  }
  return null;
}

/** One bucket's aggregate, read without walking the summary twice per field. */
function bucketStat(name: string): { count: number; p50Ms: number | null } {
  const row = perfSummary().find((entry) => entry.name === name);
  return { count: row?.count ?? 0, p50Ms: row?.p50Ms ?? null };
}

async function run(config: BenchConfig): Promise<unknown> {
  // The shiki warm-up is meant to finish before any measured open, so its sample
  // has to be read before the first `perfReset()` clears the probe buckets —
  // afterwards it looks as if the warm-up never ran. `perfSamples` returns every
  // boot of the session (a crash starts a new one), so the latest is the one
  // this run inherits.
  const shikiWarmSamples = perfSamples('shiki-worker:warm-ready');
  const flag = globalThis as NoPrefetchFlag;
  flag.__flowixNoPrefetch = config.prefetch === false;
  const restore = getWorkspaceDocumentState().activeExternalSession?.fileIdentity.path ?? null;
  const results: unknown[] = [];
  try {
    // One unmeasured open first: the very first surface mount pays for lazy
    // chunks and editor setup, and measuring it would answer a different
    // question than "non-first open".
    const warmup = config.buckets[0]?.paths[0];
    if (warmup) {
      const seen = perfSamples(JOURNEY_SAMPLE).length;
      await openPath(warmup);
      await waitForJourneySample(seen);
      await nextFrame();
    }

    for (const bucket of config.buckets) {
      perfReset();
      const samples: BenchSample[] = [];
      let anchorFailures = 0;
      for (let round = 0; round < bucket.rounds; round += 1) {
        const path = bucket.paths[round % bucket.paths.length];
        if (path === bucket.anchor) continue;
        const prefetchOn = config.interleave ? round % 2 === 0 : config.prefetch !== false;
        flag.__flowixNoPrefetch = !prefetchOn;
        // Land on another document first: opening the already-active path only
        // re-activates the surface and emits no journey sample.
        const anchorSeen = perfSamples(JOURNEY_SAMPLE).length;
        try {
          await openPath(bucket.anchor);
        } catch {
          // The anchor is scaffolding, not the measurement. A failed switch only
          // means this round cannot be a clean "open from another document".
          anchorFailures += 1;
          continue;
        }
        await waitForJourneySample(anchorSeen);
        await nextFrame();
        await nextFrame();
        flag.__flowixNoPrefetch = !prefetchOn;
        const seen = perfSamples(JOURNEY_SAMPLE).length;
        // The timeline is the only channel that preserves phase order, so each
        // sample carries its own so a slow delta can be attributed to the gap
        // that actually produced it.
        const clickedAt = performance.now();
        await openPath(path);
        const ms = await waitForJourneySample(seen);
        const trace = documentOpenTimeline()
          .filter((entry) => entry.at >= clickedAt)
          .map((entry) => ({ p: entry.phase, d: entry.deltaMs, e: entry.elapsedMs }));
        samples.push({
          path,
          ms,
          timeline: trace,
          focused: document.hasFocus(),
          visibility: document.visibilityState,
          ...lastFrameDetail(),
          layout: layoutSnapshot(),
          ...(config.interleave ? { prefetch: prefetchOn } : {}),
        });
        // Two frames let the surface settle before the next click, otherwise
        // the next open is measured against a still-committing tree.
        await nextFrame();
        await nextFrame();
      }
      const prefetch = bucketStat(PREFETCH_SAVED);
      results.push({
        label: bucket.label,
        samples,
        unresolved: samples.filter((sample) => sample.ms === null).length,
        anchorFailures,
        prefetchStarted: bucketStat(PREFETCH_START).count,
        prefetchConsumed: prefetch.count,
        prefetchSavedP50Ms: prefetch.p50Ms,
        phases: perfSummary(),
      });
    }
  } finally {
    flag.__flowixNoPrefetch = false;
    if (restore) {
      try {
        await openPath(restore);
      } catch {
        // Restoring the user's view is best effort.
      }
    }
  }
  return {
    runId: config.runId,
    prefetch: config.prefetch !== false,
    at: new Date().toISOString(),
    /**
     * Warm-up cost of the highlighter, or `null` when it had not finished before
     * the run: an empty sample list must not read as "warmed in 0ms".
     */
    shikiWarmReadyMs: shikiWarmSamples.length > 0
      ? shikiWarmSamples[shikiWarmSamples.length - 1]
      : null,
    results,
  };
}

/** Install the benchmark poller. Safe to call more than once. */
export function installOpenBench(): void {
  if (!import.meta.env.DEV) return;
  const host = window as typeof window & { __flowixOpenBenchInstalled?: boolean };
  if (host.__flowixOpenBenchInstalled) return;
  host.__flowixOpenBenchInstalled = true;

  const post = (payload: unknown) => fetch(REPORT_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(() => undefined);

  const ready = () => isWorkspaceInteractive(useWorkspaceStartupStore.getState())
    && getWorkspaceMemoState().notebooks.length > 0;

  let lastRunId = '';
  let running = false;
  const tick = async () => {
    if (running) return;
    try {
      // The workspace is not interactive yet, so opens would be cancelled and
      // the config would be spent on a run that measures nothing.
      if (!ready()) return;
      const response = await fetch(CONFIG_URL, { cache: 'no-store' });
      if (!response.ok) return;
      const config = (await response.json()) as BenchConfig;
      if (!config?.runId || config.runId === lastRunId) return;
      lastRunId = config.runId;
      running = true;
      try {
        await post(await run(config));
      } catch (error) {
        // Reported rather than swallowed: a silent failure here looks exactly
        // like "the benchmark never started".
        await post({
          runId: config.runId,
          failed: true,
          error: error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error),
        });
      } finally {
        running = false;
      }
    } catch {
      // A missing config is the normal state; a failed poll must not break the app.
    }
  };
  window.setInterval(() => void tick(), POLL_INTERVAL_MS);
  // One probe so "the sink rejected the page" can be told apart from "the bench
  // never installed". The dev server answers it without writing a file.
  void post({ probe: true, runId: 'probe', ready: ready(), at: new Date().toISOString() });
  void tick();
}
