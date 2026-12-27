import { normalizeDocumentIdentity, type DocumentIdentity } from './document-identity';
import { perfCount, perfEnabled, perfMark } from '@/lib/perf-probe';

export type DocumentBufferChangeReason = 'edited' | 'loaded' | 'save_settled' | 'merged';
type DocumentBufferChangeListener = (
  identity: DocumentIdentity,
  reason: DocumentBufferChangeReason,
) => void;
const documentBufferChangeListeners = new Set<DocumentBufferChangeListener>();

export function subscribeDocumentBufferChanges(
  listener: DocumentBufferChangeListener,
): () => void {
  documentBufferChangeListeners.add(listener);
  return () => documentBufferChangeListeners.delete(listener);
}

export function notifyDocumentBufferChanged(
  identity: DocumentIdentity,
  reason: DocumentBufferChangeReason,
): void {
  const normalized = normalizeDocumentIdentity(identity);
  const probeStartedAt = perfEnabled() ? performance.now() : 0;
  let delivered = 0;
  for (const listener of [...documentBufferChangeListeners]) {
    listener(normalized, reason);
    delivered += 1;
  }
  if (probeStartedAt !== 0) {
    perfMark('buffer-fanout-ms', performance.now() - probeStartedAt, {
      reason, listeners: delivered,
    });
    perfCount(`buffer-fanout-count:${reason}`, 1, { listeners: delivered });
  }
}
