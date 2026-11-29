import { messageRenderKey } from "@features/agent/message/render-identity";
import { translate, type AppLanguage } from "@/lib/i18n";
import {
  agentMessageValueToText,
  createAgentMessageViewModel,
} from "@features/agent/message";
import {
  normalizeToolInput,
  parseAgentCommandInput,
} from "@features/agent/tool-display";
import {
  createAgentConversationCommandList,
  createAgentConversationCommandPreview,
} from "@features/agent/conversation/ui/agent-conversation-command-renderer";
import { createChevronIcon, createToolIcon } from "@features/agent/conversation/ui/agent-conversation-icons";
import type { AgentMessage } from "@features/agent/conversation/ui/messages/message-render-context";
import { registerMessageDisposer } from "@features/agent/conversation/ui/messages/message-lifecycle";

interface ToolMessageRenderContext {
  language: AppLanguage;
  getDisplayExpanded: (message: AgentMessage) => boolean;
  setDisplayExpanded: (messageId: string, expanded: boolean) => void;
}

function findNestedToolString(
  input: unknown,
  keys: readonly string[],
  depth = 3,
): string | undefined {
  if (!input || depth < 0 || typeof input !== "object") return undefined;
  if (Array.isArray(input)) {
    for (const value of input) {
      const nested = findNestedToolString(value, keys, depth - 1);
      if (nested) return nested;
    }
    return undefined;
  }

  const record = input as Record<string, unknown>;
  for (const key of keys) {
    if (typeof record[key] === "string" && record[key].trim()) {
      return record[key].trim();
    }
  }
  for (const value of Object.values(record)) {
    const nested = findNestedToolString(value, keys, depth - 1);
    if (nested) return nested;
  }
  return undefined;
}

function getMcpToolName(message: AgentMessage): string | undefined {
  if (message.toolName?.toLowerCase() !== "mcp_tool_call") return undefined;
  return findNestedToolString(normalizeToolInput(message.toolInput), [
    "tool",
    "tool_name",
    "name",
  ]);
}

function getMcpToolSummary(summary: string, toolName: string): string {
  const prefix = `${toolName} · `;
  return summary.startsWith(prefix) ? summary.slice(prefix.length) : summary;
}

function getToolFileHref(message: AgentMessage): string | undefined {
  const display = message.toolDisplay;
  if (
    (display?.kind !== "file" && display?.kind !== "patch") ||
    !display.targetPath
  ) {
    return undefined;
  }
  return display.targetPath;
}

function createExpandableToolContent(options: {
  message: AgentMessage;
  text?: string;
  linkHref?: string;
  language: AppLanguage;
  getDisplayExpanded: (message: AgentMessage) => boolean;
  setDisplayExpanded: (messageId: string, expanded: boolean) => void;
  /** Optional DOM node whose overflow determines whether the toggle is shown. */
  measureTarget?: HTMLElement;
  /** Used for structured command content with a separate compact preview. */
  alwaysShowToggle?: boolean;
  /** Compact content rendered in the first row before the toggle. */
  leadingContent?: HTMLElement;
  /** Additional expanded content rendered below the first row. */
  expandedContent?: HTMLElement;
  /** Whether to render the generic tool input block. */
  includeInput?: boolean;
  /** Label the raw payload blocks used by Codex custom tools. */
  inputLabel?: string;
  outputText?: string;
  outputLabel?: string;
}): HTMLDivElement {
  const {
    message,
    text,
    linkHref,
    language,
    getDisplayExpanded,
    setDisplayExpanded,
  } = options;
  const content = document.createElement("div");
  content.className = "agent-conversation__message-tool-content";

  const row = document.createElement("div");
  row.className = "agent-conversation__message-tool-row";
  content.append(row);

  const summary = text === undefined
    ? null
    : document.createElement(linkHref ? "a" : "span");
  if (summary) {
    summary.className = "agent-conversation__message-tool-summary";
    if (linkHref && summary instanceof HTMLAnchorElement) {
      summary.classList.add("agent-conversation__message-tool-summary--link");
      summary.setAttribute("href", linkHref);
    }
    summary.textContent = text ?? "";
    summary.title = text ?? "";
    row.append(summary);
  } else if (options.leadingContent) {
    row.append(options.leadingContent);
  }

  if (options.expandedContent) content.append(options.expandedContent);
  if (options.includeInput !== false) {
    const inputText = agentMessageValueToText(message.toolInput);
    if (options.inputLabel) {
      content.append(createToolPayloadSection(
        options.inputLabel,
        inputText || translate(language, "agent.tools.noInput"),
      ));
    } else {
      const fullInput = document.createElement("pre");
      fullInput.className = "agent-conversation__message-tool-input";
      fullInput.textContent = inputText || translate(language, "agent.tools.noInput");
      content.append(fullInput);
    }
  }
  if (options.outputLabel && options.outputText) {
    content.append(createToolPayloadSection(options.outputLabel, options.outputText));
  }

  let isExpanded = getDisplayExpanded(message);
  let pendingVisibilityFrame: number | null = null;
  const toggle = document.createElement("button");
  toggle.type = "button";
  toggle.className = "agent-conversation__message-tool-toggle";
  toggle.append(createChevronIcon("down"));

  const syncToggleVisibility = () => {
    if (!content.isConnected) return;
    if (!isExpanded && toggle.isConnected) toggle.remove();
    const target = options.measureTarget ?? summary;
    const shouldShow = Boolean(
      isExpanded || options.alwaysShowToggle ||
      (target && target.scrollWidth > target.clientWidth + 1),
    );
    if (shouldShow && !toggle.isConnected) row.append(toggle);
    else if (!shouldShow && toggle.isConnected) toggle.remove();
  };

  const applyExpandedState = (expanded: boolean) => {
    isExpanded = expanded;
    content.classList.toggle(
      "agent-conversation__message-tool-content--expanded",
      expanded,
    );
    toggle.setAttribute("aria-expanded", String(expanded));
    const label = translate(
      language,
      expanded ? "agent.tool.collapse" : "agent.tool.expand",
    );
    toggle.setAttribute("aria-label", label);
    toggle.title = label;
    syncToggleVisibility();
  };

  toggle.addEventListener("click", (event) => {
    event.stopPropagation();
    const nextExpanded = !isExpanded;
    setDisplayExpanded(messageRenderKey(message), nextExpanded);
    applyExpandedState(nextExpanded);
  });
  toggle.addEventListener("mousedown", (event) => event.stopPropagation());
  if (isExpanded) row.append(toggle);
  applyExpandedState(isExpanded);
  pendingVisibilityFrame = requestAnimationFrame(() => {
    pendingVisibilityFrame = null;
    syncToggleVisibility();
  });
  if (typeof ResizeObserver !== "undefined") {
    const observer = new ResizeObserver(() => {
      if (!content.isConnected) {
        observer.disconnect();
        return;
      }
      syncToggleVisibility();
    });
    observer.observe(content);
    registerMessageDisposer(content, () => {
      observer.disconnect();
      if (pendingVisibilityFrame !== null) {
        cancelAnimationFrame(pendingVisibilityFrame);
        pendingVisibilityFrame = null;
      }
    });
  } else {
    registerMessageDisposer(content, () => {
      if (pendingVisibilityFrame !== null) {
        cancelAnimationFrame(pendingVisibilityFrame);
        pendingVisibilityFrame = null;
      }
    });
  }
  return content;
}

function createToolPayloadSection(label: string, value: string): HTMLDivElement {
  const section = document.createElement("div");
  section.className = "agent-conversation__message-tool-payload";
  const heading = document.createElement("span");
  heading.className = "agent-conversation__message-tool-payload-label";
  heading.textContent = label;
  const payload = document.createElement("pre");
  payload.className = "agent-conversation__message-tool-input";
  payload.textContent = value;
  section.append(heading, payload);
  return section;
}

export function createAgentConversationToolMessageParts(options: {
  message: AgentMessage;
  messageView: ReturnType<typeof createAgentMessageViewModel>;
  context: ToolMessageRenderContext;
}): HTMLElement[] {
  const { message, messageView, context } = options;
  const icon = createToolIcon(message.toolName, message.toolAgentType);
  const iconWrap = document.createElement("span");
  iconWrap.className = "agent-conversation__message-tool-icon-wrap";
  iconWrap.append(icon);

  const name = document.createElement("span");
  name.className = "agent-conversation__message-tool-name";
  name.textContent = messageView.toolLabel;

  const leading: HTMLElement[] = [iconWrap, name];
  if (message.toolError === true) {
    // A tool that did not succeed earns a quiet inline note, not an alert.
    // The detailed failure text stays inside the expandable payload, so a
    // failed read/search does not take over the transcript.
    const note = document.createElement("span");
    note.className = "agent-conversation__message-tool-error-note";
    note.textContent = translate(context.language, "agent.tools.failed");
    note.title = translate(context.language, "agent.tools.failedHint");
    leading.push(note);
  }

  if (message.messageType === "codex-custom-tool") {
    // Custom tool inputs can be arbitrary text or structured payloads. Keep
    // them in the raw expandable view instead of treating tools named `exec`
    // as shell commands.
    const content = createExpandableToolContent({
      message,
      text: messageView.toolSummary,
      language: context.language,
      getDisplayExpanded: context.getDisplayExpanded,
      setDisplayExpanded: context.setDisplayExpanded,
      alwaysShowToggle: true,
      inputLabel: translate(context.language, "agent.tools.input"),
      outputLabel: translate(context.language, "agent.tools.output"),
      outputText: message.toolData || message.content || undefined,
    });
    return [...leading, content];
  }

  const command = parseAgentCommandInput(message.toolInput);
  if (command) {
    const preview = createAgentConversationCommandPreview(command);
    const details = createAgentConversationCommandList(command, false, {
      maxItems: Number.POSITIVE_INFINITY,
      maxInlineArgs: Number.POSITIVE_INFINITY,
      truncateArgs: false,
    });
    details.classList.add("agent-conversation__command-list--details");
    const content = createExpandableToolContent({
      message,
      language: context.language,
      getDisplayExpanded: context.getDisplayExpanded,
      setDisplayExpanded: context.setDisplayExpanded,
      measureTarget: preview,
      alwaysShowToggle: true,
      leadingContent: preview,
      expandedContent: details,
      includeInput: false,
    });
    return [...leading, content];
  }

  const mcpToolName = getMcpToolName(message);
  const toolText = mcpToolName
    ? getMcpToolSummary(messageView.toolSummary, mcpToolName)
    : messageView.toolSummary;
  const content = createExpandableToolContent({
    message,
    text: toolText,
    linkHref: getToolFileHref(message),
    language: context.language,
    getDisplayExpanded: context.getDisplayExpanded,
    setDisplayExpanded: context.setDisplayExpanded,
  });
  if (!mcpToolName) return [...leading, content];

  const concreteName = document.createElement("span");
  concreteName.className = "agent-conversation__message-tool-concrete-name";
  concreteName.textContent = mcpToolName;
  return [...leading, concreteName, content];
}
