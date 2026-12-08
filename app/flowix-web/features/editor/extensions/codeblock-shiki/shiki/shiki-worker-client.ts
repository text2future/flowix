import { perfMark } from '@/lib/perf-probe'
import type {
  ShikiHighlightBlockResult,
  ShikiHighlightInput,
} from './shiki-decorations'

interface WorkerReply {
  id: number
  ok: boolean
  blocks?: ShikiHighlightBlockResult[]
  workerMs?: number
  error?: string
}

let worker: Worker | null = null
/**
 * The worker is a module singleton, so booting it is once per session. The
 * flag keeps later `warmShikiWorker()` calls from spending a message on an
 * engine that already exists; a crash clears it so the rebuild boots again.
 */
let warmed = false
let nextRequestId = 0
const pending = new Map<number, {
  resolve: (reply: WorkerReply) => void
  reject: (error: Error) => void
}>()

/**
 * Rejections are tagged by origin because the failure modes have nothing in
 * common operationally: `Crash` / `MessageError` tear the worker down and pay
 * the WASM boot again, `Reply` means the grammar threw inside the worker,
 * `PostMessage` never reached it, and `Unavailable` means there was no worker
 * to reach. Callers only see `error.message`, so without the tag the
 * open-document trace records an identical-looking failure for all of them.
 */
type ShikiWorkerFailure =
  | 'ShikiWorkerCrash'
  | 'ShikiWorkerMessageError'
  | 'ShikiWorkerReply'
  | 'ShikiWorkerPostMessage'
  | 'ShikiWorkerUnavailable'

function workerError(kind: ShikiWorkerFailure, message: string): Error {
  const error = new Error(message)
  error.name = kind
  return error
}

function failWorker(kind: ShikiWorkerFailure, error: Error): void {
  for (const request of pending.values()) request.reject(workerError(kind, error.message))
  pending.clear()
  worker?.terminate()
  worker = null
  warmed = false
}

function getWorker(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./shiki-tokenizer.worker.ts', import.meta.url), { type: 'module' })
  worker.addEventListener('message', (event: MessageEvent<WorkerReply>) => {
    const request = pending.get(event.data.id)
    if (!request) return
    pending.delete(event.data.id)
    if (event.data.ok) request.resolve(event.data)
    else request.reject(workerError('ShikiWorkerReply', event.data.error ?? 'Shiki worker failed'))
  })
  worker.addEventListener('error', (event) => {
    failWorker('ShikiWorkerCrash', new Error(event.message || 'Shiki worker crashed'))
  })
  worker.addEventListener('messageerror', () => {
    failWorker('ShikiWorkerMessageError', new Error('Shiki worker returned an unreadable result'))
  })
  return worker
}

/**
 * Start the worker and its WASM engine now, without tokenizing anything.
 *
 * The engine boot (worker spawn + Oniguruma instantiation + theme registration)
 * is the fixed cost behind "the first code block stays plain for a moment after
 * the note appears". It is paid once per session, so it should happen as early
 * as something else can hide it: `lazy-document-editor` calls this the moment
 * the editor chunk resolves, which overlaps the boot with the chunk's own
 * compile and with the ProseMirror construction that follows. The plugin view
 * still calls it on mount as a fallback for documents opened without the lazy
 * boundary, and repeat calls become no-ops after the first one.
 */
export function warmShikiWorker(): void {
  if (warmed || typeof Worker === 'undefined') return
  warmed = true
  const id = ++nextRequestId
  const startedAt = performance.now()
  // The boot is reported separately from the open trace: it is meant to land
  // before any document open, so its cost must be visible outside `open-doc:*`
  // or it looks like the open got slower for no reason.
  pending.set(id, {
    resolve: () => perfMark('shiki-worker:warm-ready', performance.now() - startedAt),
    reject: (error) => perfMark('shiki-worker:warm-failed', performance.now() - startedAt, {
      error: error.message,
    }),
  })
  try {
    getWorker().postMessage({ id, blocks: [] })
  } catch {
    warmed = false
    pending.delete(id)
  }
}

export function tokenizeCodeBlocksInWorker(
  blocks: readonly ShikiHighlightInput[],
): Promise<WorkerReply> {
  if (blocks.length === 0) {
    return Promise.resolve({ id: 0, ok: true, blocks: [], workerMs: 0 })
  }
  if (typeof Worker === 'undefined') {
    return Promise.reject(workerError('ShikiWorkerUnavailable', 'Web Workers are unavailable'))
  }

  const id = ++nextRequestId
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    try {
      getWorker().postMessage({ id, blocks })
    } catch (error) {
      pending.delete(id)
      reject(error instanceof Error
        ? error
        : workerError('ShikiWorkerPostMessage', String(error)))
    }
  })
}
