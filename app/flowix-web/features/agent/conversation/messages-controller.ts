import type { AgentTypeKey } from "@/types/agent";
import type { ChatMessage } from "@/types";
import type { AppLanguage, I18nKey } from "@/lib/i18n";
import type { ThreadState } from "@features/agent/store/thread-runtime-state";
import {
  MessageViewportController,
  type ConversationMessageStateSnapshot,
} from "@features/agent/conversation/ui/messages/message-viewport-controller";
import { ThreadMessageRenderController } from "@features/agent/conversation/ui/messages/thread-message-render-controller";

export interface AgentConversationMessagesControllerOptions {
  body: HTMLElement;
  loadingIndicator: HTMLDivElement;
  bottomFollowThresholdPx: number;
  topHistoryLoadThresholdPx: number;
  scrollDeltaEpsilonPx: number;
  onAtBottomChange?: (atBottom: boolean) => void;
  getRuntimeThreadId: () => string | null;
  getConversationMessageState: () => ConversationMessageStateSnapshot | null;
  loadMoreMessages: (threadId: string) => void;
  getLanguage: () => AppLanguage;
  getTypeKey: () => AgentTypeKey;
  getImageSpacePath?: (filePath: string) => string | null;
  t: (key: I18nKey) => string;
  createHistoryLoadingSkeleton: () => HTMLDivElement;
  createExternalAgentEmptySettings: () => HTMLElement;
  onForkMessage?: (message: ChatMessage) => void | Promise<void>;
}

export interface AgentConversationMessagesRenderInput {
  messages: ThreadState["messages"];
  isLoading: boolean;
  shouldRenderMessages: boolean;
  /** Dedicated conversation history is loading before any cached message is available. */
  isInitialHistoryLoading?: boolean;
}

export class AgentConversationMessagesController {
  private readonly viewport: MessageViewportController;
  private readonly renderer: ThreadMessageRenderController;

  constructor(options: AgentConversationMessagesControllerOptions) {
    this.viewport = new MessageViewportController({
      body: options.body,
      bottomFollowThresholdPx: options.bottomFollowThresholdPx,
      topHistoryLoadThresholdPx: options.topHistoryLoadThresholdPx,
      scrollDeltaEpsilonPx: options.scrollDeltaEpsilonPx,
      onAtBottomChange: options.onAtBottomChange,
      getRuntimeThreadId: options.getRuntimeThreadId,
      getConversationMessageState: options.getConversationMessageState,
      loadMoreMessages: options.loadMoreMessages,
    });
    this.renderer = new ThreadMessageRenderController({
      body: options.body,
      loadingIndicator: options.loadingIndicator,
      messageViewport: this.viewport,
      getLanguage: options.getLanguage,
      getTypeKey: options.getTypeKey,
      getImageSpacePath: options.getImageSpacePath,
      t: options.t,
      createHistoryLoadingSkeleton: options.createHistoryLoadingSkeleton,
      createExternalAgentEmptySettings: options.createExternalAgentEmptySettings,
      onForkMessage: options.onForkMessage,
    });
  }

  handleScroll(): void {
    this.viewport.handleScroll();
  }

  handleUserScrollIntent(deltaY: number): void {
    this.viewport.handleUserScrollIntent(deltaY);
  }

  scrollToBottom(): void {
    this.viewport.scrollToBottom();
  }

  scrollToBottomSmooth(): void {
    this.viewport.scrollToBottomSmooth();
  }

  render(input: AgentConversationMessagesRenderInput): void {
    this.renderer.render({
      ...input,
      isInitialHistoryLoading: input.isInitialHistoryLoading ?? false,
    });
  }

  dispose(): void {
    this.viewport.dispose();
    this.renderer.dispose();
  }
}
