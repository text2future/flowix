import type { AgentTypeKey } from "@/types/agent";
import { useAgentDataStore } from "@features/agent/store/agent-data-store";
import { useAgentWorkspaceStore } from "@features/agent/store/agent-workspace-store";

export interface AgentConversationSettingsSubscriptionsOptions {
  getTypeKey: () => AgentTypeKey;
  refreshSettings: () => void;
  isSettingsOpen: () => boolean;
  renderSettingsPopover: () => void;
}

type Unsubscribe = () => void;

/** Keep the controller-owned conversation settings UI in sync with its stores. */
export class AgentConversationSettingsSubscriptionsController {
  private readonly options: AgentConversationSettingsSubscriptionsOptions;
  private unsubscribes: Unsubscribe[] = [];

  constructor(options: AgentConversationSettingsSubscriptionsOptions) {
    this.options = options;
  }

  subscribe(): void {
    this.dispose();
    this.unsubscribes = [
      useAgentDataStore.subscribe((state, previous) => {
        const typeKey = this.options.getTypeKey();
        const current = state.agents[typeKey];
        const prior = previous.agents[typeKey];
        const preferenceChanged = current.user.model !== prior.user.model
          || current.user.permission !== prior.user.permission
          || current.user.mode !== prior.user.mode
          || current.user.reasoningEffort !== prior.user.reasoningEffort
          || current.user.reasoningByModel !== prior.user.reasoningByModel
          || current.user.serviceTier !== prior.user.serviceTier;
        const modelCatalogChanged = current.catalog.models !== prior.catalog.models;
        if (preferenceChanged || modelCatalogChanged) this.refreshSettings();
      }),
      useAgentWorkspaceStore.subscribe((state, previous) => {
        if (state.workspace !== previous.workspace) this.refreshSettings();
      }),
    ];
  }

  dispose(): void {
    for (const unsubscribe of this.unsubscribes) unsubscribe();
    this.unsubscribes = [];
  }

  private refreshSettings(): void {
    this.options.refreshSettings();
    if (this.options.isSettingsOpen()) this.options.renderSettingsPopover();
  }
}
