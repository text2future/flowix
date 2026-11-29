import type { AgentRunState, AgentTypeKey, StatusInfo, UsageInfo } from "@/types/agent";
import type { ThreadState } from "@features/agent/store/thread-runtime-state";

/**
 * The compact runtime state required by the standalone conversation badge.
 */
export interface AgentConversationBadgeRuntimeState {
  lastRun?: ThreadState["lastRun"];
  activeRunId: string | null;
  runs: ThreadState["runs"];
}

export interface AgentConversationBadgeData {
  runId: string | undefined;
  model: string | undefined;
  /** Full nested token usage breakdown — see [`UsageInfo`]. */
  usage?: UsageInfo;
  /** Provider-specific status snapshot — see [`StatusInfo`]. */
  statusInfo?: StatusInfo;
}

export function computeAgentConversationBadgeData(options: {
  threadState: AgentConversationBadgeRuntimeState | undefined;
  codexModel: string | undefined;
  typeKey: AgentTypeKey;
}): AgentConversationBadgeData {
  const { threadState, codexModel, typeKey } = options;
  const activeRun = threadState?.activeRunId
    ? threadState.runs[threadState.activeRunId]
    : undefined;
  const latestRun = activeRun ?? (threadState?.lastRun
    ? undefined
    : Object.values(threadState?.runs ?? {}).reduce<AgentRunState | undefined>((latest, run) =>
        !latest || run.startedAt > latest.startedAt ? run : latest,
      undefined));
  const run = activeRun ?? threadState?.lastRun ?? latestRun;
  let model = run?.modelId ?? run?.model;
  const usage = run?.usage;
  const statusInfo = run?.statusInfo;

  if (!model && typeKey === "codex" && codexModel && codexModel !== "inherit") {
    model = codexModel;
  }

  return { runId: run?.runId, model, usage, statusInfo };
}
