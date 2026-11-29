// 桶式导出：仅供外部消费者使用。子目录内部互引请保留单文件路径，避免自循环。
export {
  createAgentConversationMessageElement,
  type AgentConversationMessageElementResult,
} from "./message-item-renderer";
export {
  appendRenderedAgentMessagesToTail,
  createRenderedAgentMessageList,
  getRenderedAgentMessages,
  patchLastRenderedAgentMessage,
  type AgentConversationMessagePatchOptions,
  type AgentConversationMessageRenderContext,
  type RenderedAgentMessageCache,
} from "./message-list-renderer";
export {
  recordMessageRenderPlan,
  type MessageRenderPlanKind,
  type MessageRenderPlanStats,
} from "./message-render-plan";
export {
  MessageViewportController,
  type ConversationMessageStateSnapshot,
  type MessageRenderScrollOptions,
  type MessageRenderScrollState,
  type MessageViewportControllerOptions,
} from "./message-viewport-controller";
export {
  ThreadMessageRenderController,
  type ThreadMessageRenderControllerOptions,
  type ThreadMessageRenderInput,
} from "./thread-message-render-controller";
export {
  areAgentRenderItemsEqual,
  groupAgentMessages,
  type AgentRenderItem,
  type AgentToolGroupStatus,
} from "./tool-grouping";
