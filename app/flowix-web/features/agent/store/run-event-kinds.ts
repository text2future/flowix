import type { AgentEvent } from "@/types/agent";

/**
 * 表明「thread 已经应当处于 active，但调用方还没记录 stream_start」的事件类型。
 *
 * 有两个消费点会据此补丁式合成一个 stream_start：
 * - `store/stream-event-dispatcher`（ThreadProjection 新路径）
 * - `store/thread-runtime-state`（ThreadState 旧路径，待删除）
 *
 * 这里用 Set 而不是两处各写一条 `||` 链：两份实现已经漂移过一次
 * （旧路径漏了 `context_compaction`），新增事件类型必须只改这一处。
 */
const RUN_ACTIVE_HINT_KINDS: ReadonlySet<AgentEvent["kind"]> = new Set([
  "text_delta",
  "final_message",
  "reasoning_delta",
  "context_compaction",
  "tool_call",
  "tool_result",
]);

export function isRunActiveHint(kind: AgentEvent["kind"]): boolean {
  return RUN_ACTIVE_HINT_KINDS.has(kind);
}
