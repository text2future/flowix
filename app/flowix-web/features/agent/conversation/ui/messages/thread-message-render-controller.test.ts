import { describe, expect, it, vi } from "vitest";
import type { AgentTypeKey } from "@/types/agent";
import { ThreadMessageRenderController } from "@features/agent/conversation/ui/messages/thread-message-render-controller";
import { MessageViewportController, type MessageViewportControllerOptions } from "@features/agent/conversation/ui/messages/message-viewport-controller";

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));

function createController(
  typeKey: AgentTypeKey,
  existing?: { body: HTMLElement; loadingIndicator: HTMLDivElement },
  viewportOptions?: Partial<MessageViewportControllerOptions>,
) {
  const body = existing?.body ?? document.createElement("div");
  const loadingIndicator = existing?.loadingIndicator ?? document.createElement("div");
  loadingIndicator.className = "agent-conversation__loading";
  /*
   * 4 个 cell 的内联 --cell-step 对应 DOM 顺序 0..3。若不写,
   * var(--cell-step, 0) 回退到 0 → 4 个 cell 同步运行, 关键帧起始 0%
   * 即底色,视觉上"停在底色无动画"; text 的扫光是 background-position 位
   * 移,任何位置都是非底色,所以看起来正常。
   */
  loadingIndicator.innerHTML =
    '<span class="agent-conversation__loading-cells" aria-hidden="true">' +
    '<span class="agent-conversation__loading-cell" style="--cell-step:0"></span>' +
    '<span class="agent-conversation__loading-cell" style="--cell-step:1"></span>' +
    '<span class="agent-conversation__loading-cell" style="--cell-step:2"></span>' +
    '<span class="agent-conversation__loading-cell" style="--cell-step:3"></span>' +
    '</span>' +
    '<span class="agent-conversation__loading-text"></span>';
  if (loadingIndicator.parentNode !== body) body.append(loadingIndicator);

  const messageViewport = new MessageViewportController({
    body,
    bottomFollowThresholdPx: 64,
    topHistoryLoadThresholdPx: 64,
    scrollDeltaEpsilonPx: 2,
    getRuntimeThreadId: () => null,
    getConversationMessageState: () => null,
    loadMoreMessages: vi.fn(),
    ...viewportOptions,
  });

  const createExternalAgentEmptySettings = vi.fn(() => {
    const el = document.createElement("div");
    el.className =
      "agent-conversation__empty agent-conversation__empty--codex-settings";
    el.append(document.createElement("button"));
    return el;
  });

  const controller = new ThreadMessageRenderController({
    body,
    loadingIndicator,
    messageViewport,
    getLanguage: () => "zh-CN",
    getTypeKey: () => typeKey,
    t: (key) => key,
    createHistoryLoadingSkeleton: () => {
      const skeleton = document.createElement("div");
      skeleton.className = "agent-conversation__skeleton";
      return skeleton;
    },
    createExternalAgentEmptySettings,
  });

  return {
    body,
    loadingIndicator,
    controller,
    messageViewport,
    createExternalAgentEmptySettings,
  };
}

describe("Codex history DOM reconciliation", () => {
  it("keeps the list, older rows and the next turn mounted when replacing an old turn", () => {
    const { body, controller } = createController("codex");
    const message = (id: string, role: "user" | "assistant", turn: string) => ({
      id, role, codexTurnId: turn, content: id, timestamp: "2026-01-01T00:00:00Z", isCompleted: true,
    });
    const prefix = message("prefix", "user", "older");
    const user = message("user", "user", "t1");
    const draft = message("draft", "assistant", "t1");
    const next = message("next", "user", "t2");
    const render = (messages: import("@/types").ChatMessage[]) => controller.render({
      messages, isLoading: false, shouldRenderMessages: true,
    });
    render([prefix, user, draft, next]);
    const list = body.querySelector(".agent-conversation__messages")!;
    const first = list.children[0];
    const latest = list.children[3];
    render([prefix, user, message("native", "assistant", "t1"), next]);
    expect(body.querySelector(".agent-conversation__messages")).toBe(list);
    expect(list.children[0]).toBe(first);
    expect(list.children[3]).toBe(latest);
    expect(list.textContent).toContain("native");
    expect(list.textContent).not.toContain("draft");
    controller.dispose();
  });
});

describe("ThreadMessageRenderController empty settings", () => {
  it.each(["assistant", "tool"] as const)("highlights a retained streaming reply when a later %s is appended", async (nextRole) => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    const { body, controller } = createController("claudecode");
    try {
      const first = {
        id: "code-reply", role: "assistant" as const,
        content: "```css\n.foo { color: red; }\n```",
        timestamp: new Date().toISOString(),
      };
      const second = {
        id: "later-reply", role: nextRole,
        content: "Finished", timestamp: new Date().toISOString(),
        ...(nextRole === "tool" ? { toolName: "Bash", toolCallId: "call-1", toolInput: { command: "pwd" }, isLoading: false } : {}),
      };
      const render = (messages: import("@/types").ChatMessage[], isLoading: boolean) => {
        controller.render({
          messages, isLoading, shouldRenderMessages: true,
        });
        while (frames.length) frames.shift()?.(0);
      };

      render([first], true);
      const row = body.querySelector(".agent-conversation__message--assistant");
      expect(row?.querySelector("code span[style*='color']")).toBeNull();

      render([first, second], true);
      render([first, second], false);
      expect(body.querySelector(".agent-conversation__message--assistant")).toBe(row);
      await vi.waitFor(() => {
        expect(row?.querySelector("code span[style*='color']")).not.toBeNull();
      });
    } finally {
      controller.dispose();
      vi.unstubAllGlobals();
    }
  });

  it("retains the DOM node and reasoning expansion when a Pi draft obtains its native id", () => {
    const { body, controller } = createController("pi");
    const draft: import("@/types").ChatMessage = {
      id: "draft:run:reasoning:1", renderKey: "draft:run:reasoning:1", messageId: null,
      role: "reasoning" as const, content: "Visible reasoning", timestamp: new Date().toISOString(), isCompleted: false,
    };
    const render = (messages: typeof draft[]) => controller.render({
      messages, isLoading: false, shouldRenderMessages: true,
    });
    render([draft]);
    const item = body.querySelector<HTMLElement>(".agent-conversation__message--reasoning")!;
    const header = item.querySelector<HTMLButtonElement>(".agent-conversation__message-reasoning-header")!;
    header.click(); // Explicitly collapse, then expand; keep the user's override.
    header.click();
    render([{ ...draft, id: "native-entry", messageId: "native-entry", isCompleted: true }]);
    expect(body.querySelector(".agent-conversation__message--reasoning")).toBe(item);
    expect(item.classList.contains("agent-conversation__message--reasoning-collapsed")).toBe(false);
    controller.dispose();
  });

  it("builds a large history across animation frames while keeping the skeleton visible", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    try {
      const { body, controller } = createController("claudecode");
      const messages = Array.from({ length: 31 }, (_, index) => ({
        id: `end-${index}`,
        role: "end" as const,
        content: `message ${index}`,
        timestamp: new Date().toISOString(),
      }));

      controller.render({
        messages,
        isLoading: false,
        shouldRenderMessages: true,
      });

      expect(body.querySelector(".agent-conversation__skeleton")).not.toBeNull();
      expect(body.querySelector(".agent-conversation__messages")).toBeNull();

      while (frames.length > 0) frames.shift()?.(0);

      expect(body.querySelector(".agent-conversation__skeleton")).toBeNull();
      expect(body.querySelectorAll(".agent-conversation__message")).toHaveLength(31);
      controller.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("does not show the skeleton when a completed long history is updated", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    try {
      const { body, controller } = createController("codex");
      const initialMessages = Array.from({ length: 31 }, (_, index) => ({
        id: `end-${index}`,
        role: "end" as const,
        content: `message ${index}`,
        timestamp: new Date().toISOString(),
      }));

      controller.render({
        messages: initialMessages,
        isLoading: false,
        shouldRenderMessages: true,
      });
      while (frames.length > 0) frames.shift()?.(0);

      const updatedMessages = initialMessages.map((message, index) =>
        index === initialMessages.length - 1
          ? { ...message, content: "hello" }
          : { ...message },
      );
      controller.render({
        messages: updatedMessages,
        isLoading: false,
        shouldRenderMessages: true,
      });

      expect(body.querySelector(".agent-conversation__skeleton")).toBeNull();
      expect(body.querySelector(".agent-conversation__messages")).not.toBeNull();
      expect(body.textContent).toContain("hello");
      controller.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("defers completed reasoning Markdown until the collapsed row is expanded", () => {
    const { body, controller } = createController("claudecode");

    controller.render({
      messages: [{
        id: "large-reasoning",
        role: "reasoning",
        content: "# Expensive reasoning\n\nBody",
        isCompleted: true,
        timestamp: new Date().toISOString(),
      }],
      isLoading: false,
      shouldRenderMessages: true,
    });

    const item = body.querySelector<HTMLElement>(
      ".agent-conversation__message--reasoning",
    );
    const content = item?.querySelector<HTMLElement>(
      ".agent-conversation__message-content",
    );
    expect(item?.classList.contains(
      "agent-conversation__message--reasoning-collapsed",
    )).toBe(true);
    expect(content?.childNodes).toHaveLength(0);

    item?.querySelector<HTMLButtonElement>(
      ".agent-conversation__message-reasoning-header",
    )?.click();

    expect(content?.textContent).toContain("Expensive reasoning");
  });

  it("shows the shared skeleton while dedicated history loads without cached messages", () => {
    const { body, controller, createExternalAgentEmptySettings } =
      createController("codex");

    controller.render({
      messages: [],
      isLoading: false,
      shouldRenderMessages: true,
      isInitialHistoryLoading: true,
    });

    expect(body.querySelector(".agent-conversation__skeleton")).not.toBeNull();
    expect(createExternalAgentEmptySettings).not.toHaveBeenCalled();
  });

  it("keeps cached messages visible during an initial history refresh", () => {
    const { body, controller } = createController("codex");

    controller.render({
      messages: [{
        id: "cached-user",
        role: "user",
        content: "cached message",
        timestamp: new Date().toISOString(),
      }],
      isLoading: false,
      shouldRenderMessages: true,
      isInitialHistoryLoading: true,
    });

    expect(body.querySelector(".agent-conversation__skeleton")).toBeNull();
    expect(body.textContent).toContain("cached message");
  });

  it("DeepSeek Harness empty card renders runtime settings", () => {
    const { body, controller, createExternalAgentEmptySettings } =
      createController("dsh");

    controller.render({
      messages: [],
      isLoading: false,
      shouldRenderMessages: true,
    });

    expect(createExternalAgentEmptySettings).toHaveBeenCalledTimes(1);
    expect(
      body.querySelector(".agent-conversation__empty--codex-settings"),
    ).not.toBeNull();
  });

  it("codex empty card renders runtime settings", () => {
    const { body, controller, createExternalAgentEmptySettings } =
      createController("codex");

    controller.render({
      messages: [],
      isLoading: false,
      shouldRenderMessages: true,
    });

    expect(createExternalAgentEmptySettings).toHaveBeenCalledTimes(1);
    expect(
      body.querySelector(".agent-conversation__empty--codex-settings"),
    ).not.toBeNull();
  });

  it("replaces the existing empty settings card on repeated empty renders", () => {
    const { body, controller } = createController("codex");
    const input = {
      messages: [],
      isLoading: false,
      shouldRenderMessages: true,
    };

    controller.render(input);
    controller.render(input);

    expect(
      body.querySelectorAll(".agent-conversation__empty--codex-settings"),
    ).toHaveLength(1);
  });

  it("removes an empty settings card left by a previous controller instance", () => {
    const first = createController("codex");
    const input = {
      messages: [],
      isLoading: false,
      shouldRenderMessages: true,
    };

    first.controller.render(input);
    first.controller.dispose();

    const second = createController("codex", first);
    second.controller.render(input);

    expect(
      first.body.querySelectorAll(".agent-conversation__empty--codex-settings"),
    ).toHaveLength(1);
    second.controller.dispose();
  });

  it("removes the empty settings card when the first message renders", () => {
    const { body, controller } = createController("codex");

    controller.render({
      messages: [],
      isLoading: false,
      shouldRenderMessages: true,
    });
    controller.render({
      messages: [
        {
          id: "u1",
          role: "user",
          content: "hello",
          timestamp: new Date().toISOString(),
        },
      ],
      isLoading: false,
      shouldRenderMessages: true,
    });

    expect(
      body.querySelector(".agent-conversation__empty--codex-settings"),
    ).toBeNull();
    expect(body.querySelector(".agent-conversation__messages")).not.toBeNull();
  });

});

describe("ThreadMessageRenderController run-end re-parse", () => {
  it("preserves historical actions across append and restores the current actions on run end", () => {
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    try {
      const { body, controller } = createController("dsh");
      const history = [
        {
          id: "u1",
          role: "user" as const,
          content: "first",
          timestamp: new Date().toISOString(),
          isCompleted: true,
        },
        {
          id: "a1",
          role: "assistant" as const,
          content: "answer 1",
          timestamp: new Date().toISOString(),
          isCompleted: true,
        },
      ];
      const currentUser = {
        id: "u2",
        role: "user" as const,
        content: "second",
        timestamp: new Date().toISOString(),
        isCompleted: true,
      };
      const currentAssistant = {
        id: "a2",
        role: "assistant" as const,
        content: "answer 2",
        timestamp: new Date().toISOString(),
        isCompleted: false,
      };

      controller.render({
        messages: history,
        isLoading: false,
        shouldRenderMessages: true,
      });
      controller.render({
        messages: [...history, currentUser, currentAssistant],
        isLoading: true,
        shouldRenderMessages: true,
      });

      const list = body.querySelector<HTMLElement>(".agent-conversation__messages");
      expect(body.querySelectorAll(".agent-conversation__message-actions")).toHaveLength(1);
      expect(list?.children[1].querySelector(".agent-conversation__message-actions")).not.toBeNull();
      expect(list?.children[3].querySelector(".agent-conversation__message-actions")).toBeNull();

      controller.render({
        messages: [
          ...history,
          currentUser,
          { ...currentAssistant, isCompleted: true },
        ],
        isLoading: false,
        shouldRenderMessages: true,
      });

      expect(body.querySelectorAll(".agent-conversation__message-actions")).toHaveLength(2);
      expect(list?.children[3].querySelector(".agent-conversation__message-actions")).not.toBeNull();
      controller.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("re-parses the last assistant message on run end to canonicalize loose lists", () => {
    // rAF 同步执行, 让流式态 renderNow 立即落地 (更新 wasLoading)
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return 0;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    try {
      const { body, controller } = createController("dsh");
      const streaming = {
        id: "a1",
        role: "assistant" as const,
        content: "- item 1\n\n- item 2",
        timestamp: new Date().toISOString(),
      };

      // 流式中(isLoading=true): 末条 isStreaming=true -> 增量切分, 拆成两个 ul
      controller.render({
        messages: [streaming],
        isLoading: true,
        shouldRenderMessages: true,
      });
      expect(body.querySelectorAll("ul")).toHaveLength(2);

      // run 结束(isLoading 下降沿): loadingJustEnded 触发 patch-last forceFinalize
      controller.render({
        messages: [streaming],
        isLoading: false,
        shouldRenderMessages: true,
      });
      const uls = body.querySelectorAll("ul");
      expect(uls).toHaveLength(1);
      expect(uls[0].querySelectorAll("li")).toHaveLength(2);
      // loose list 条目被 <p> 包裹 (tight list 不会)
      expect(uls[0].querySelector("li p")).not.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("ThreadMessageRenderController tool group regions", () => {
  it("keeps completed tools in the details region and running tools in the trailing region", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return undefined as unknown as number;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    try {
      const { body, controller } = createController("codex");
      const tool = (id: string, isLoading = false) => ({
        id,
        role: "tool" as const,
        content: isLoading ? "" : "done",
        timestamp: "2026-09-03T00:00:00.000Z",
        toolName: "read",
        toolInput: { path: `${id}.md` },
        isLoading,
      });
      const t1 = tool("t1");
      const t2 = tool("t2", true);

      controller.render({
        messages: [t1, t2],
        isLoading: true,
        shouldRenderMessages: true,
      });
      expect(body.querySelectorAll(
        ".agent-conversation__tool-group-completed-tools > .agent-conversation__message",
      )).toHaveLength(0);
      expect(body.querySelectorAll(
        ".agent-conversation__tool-group-running-tools > .agent-conversation__message",
      )).toHaveLength(1);
      expect(body.querySelector(".agent-conversation__tool-group-running-tool")?.textContent)
        .toContain("t2.md");

      body.querySelector<HTMLButtonElement>(
        ".agent-conversation__tool-group-header",
      )?.click();
      expect(body.querySelectorAll(
        ".agent-conversation__tool-group-completed-tools > .agent-conversation__message",
      )).toHaveLength(1);
      expect(body.querySelectorAll(
        ".agent-conversation__tool-group-running-tools > .agent-conversation__message",
      )).toHaveLength(1);
      expect(
        (body.querySelector(".agent-conversation__tool-group-completed-tools")?.compareDocumentPosition(
          body.querySelector(".agent-conversation__tool-group-running-tools") as Node,
        ) ?? 0) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();

      const t3 = tool("t3", true);
      controller.render({
        messages: [t1, t2, t3],
        isLoading: true,
        shouldRenderMessages: true,
      });
      expect(body.querySelectorAll(
        ".agent-conversation__tool-group-running-tools > .agent-conversation__message",
      )).toHaveLength(2);
      expect(body.querySelector(".agent-conversation__tool-group-running-tools")?.textContent)
        .toContain("t3.md");

      controller.render({
        messages: [t1, t2, { ...t3, content: "still running" }],
        isLoading: true,
        shouldRenderMessages: true,
      });
      expect(body.querySelectorAll(
        ".agent-conversation__tool-group-running-tools > .agent-conversation__message",
      )).toHaveLength(2);
      expect(body.querySelector(".agent-conversation__tool-group-running-tools")?.textContent)
        .toContain("t3.md");

      controller.render({
        messages: [t1, { ...t2, content: "done", isLoading: false }, { ...t3, content: "done", isLoading: false }, {
          id: "assistant-1",
          role: "assistant",
          content: "next step",
          timestamp: "2026-09-03T00:00:00.000Z",
        }],
        isLoading: true,
        shouldRenderMessages: true,
      });
      vi.advanceTimersByTime(300);
      expect(body.querySelectorAll(
        ".agent-conversation__tool-group-running-tools > .agent-conversation__message",
      )).toHaveLength(0);
      controller.dispose();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("moves a tool from the running region into completed details", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return undefined as unknown as number;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    try {
      const { body, controller } = createController("codex");
      const tool = (id: string, isLoading: boolean) => ({
        id,
        role: "tool" as const,
        content: isLoading ? "" : "done",
        timestamp: "2026-09-03T00:00:00.000Z",
        toolName: "read",
        toolInput: { path: `${id}.md` },
        isLoading,
      });
      const running = tool("running", true);

      controller.render({
        messages: [tool("done", false), running],
        isLoading: true,
        shouldRenderMessages: true,
      });

      vi.advanceTimersByTime(300);
      expect(body.querySelectorAll(
        ".agent-conversation__tool-group-running-tools > .agent-conversation__message",
      )).toHaveLength(1);

      controller.render({
        messages: [tool("done", false), tool("running", false)],
        isLoading: false,
        shouldRenderMessages: true,
      });

      expect(body.querySelectorAll(
        ".agent-conversation__tool-group-running-tools > .agent-conversation__message",
      )).toHaveLength(0);
      body.querySelector<HTMLButtonElement>(
        ".agent-conversation__tool-group-header",
      )?.click();
      expect(body.querySelectorAll(
        ".agent-conversation__tool-group-completed-tools > .agent-conversation__message",
      )).toHaveLength(2);
      controller.dispose();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("keeps the Agent running indicator visible for at least one second", () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return undefined as unknown as number;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    try {
      const { body, controller } = createController("codex");
      const input = {
        messages: [],
        shouldRenderMessages: true,
      };

      controller.render({ ...input, isLoading: true });
      const cells = body.querySelector<HTMLElement>(".agent-conversation__loading-cells");
      const text = body.querySelector<HTMLElement>(".agent-conversation__loading-text");
      expect(cells?.hidden).toBe(false);
      expect(text?.hidden).toBe(false);

      controller.render({ ...input, isLoading: false });
      vi.advanceTimersByTime(999);
      expect(cells?.hidden).toBe(false);
      expect(text?.hidden).toBe(false);
      vi.advanceTimersByTime(1);
      expect(cells?.hidden).toBe(true);
      expect(text?.hidden).toBe(true);
      controller.dispose();
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });

  it("does not expose completed historical tools when a running thread is restored", () => {
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      cb(0);
      return undefined as unknown as number;
    });
    vi.stubGlobal("cancelAnimationFrame", () => undefined);
    try {
      const { body, controller } = createController("codex");
      const tool = (id: string) => ({
        id,
        role: "tool" as const,
        content: "done",
        timestamp: "2026-09-03T00:00:00.000Z",
        toolName: "read",
        toolInput: { path: `${id}.md` },
        isLoading: false,
      });

      controller.render({
        messages: [tool("t1"), tool("t2")],
        isLoading: true,
        shouldRenderMessages: true,
      });

      expect(body.querySelectorAll(".agent-conversation__tool-group-running-tools > .agent-conversation__message"))
        .toHaveLength(0);
      controller.dispose();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});


it("anchors a history prepend to the current visible row while other content grows", () => {
  let loadingMore = false;
  let extraHeight = 0;
  const loadMoreMessages = vi.fn(() => { loadingMore = true; });
  const { body, controller, messageViewport } = createController("codex", undefined, {
    getRuntimeThreadId: () => "thread",
    getConversationMessageState: () => ({ loadingMore, hasMoreHistory: true, oldestSequence: 10 }),
    loadMoreMessages,
  });
  const row = (id: string) => ({ id, role: "assistant" as const, content: id,
    timestamp: "2026-01-01T00:00:00Z", isCompleted: true });
  const current = [row("first"), row("second"), row("third")];
  Object.defineProperties(body, {
    clientHeight: { value: 100 },
    scrollHeight: { get: () => (body.querySelector(".agent-conversation__messages")?.children.length ?? 0) * 100 + extraHeight },
  });
  const render = (messages: typeof current) => controller.render({
    messages, isLoading: false, shouldRenderMessages: true,
  });
  render(current);
  const list = body.querySelector(".agent-conversation__messages")!;
  const first = list.children[0];
  for (const child of Array.from(list.children)) {
    child.getBoundingClientRect = () => new DOMRect(0,
      Array.from(list.children).indexOf(child) * 100 - body.scrollTop, 400, 100);
  }
  body.scrollTop = 20;
  messageViewport.handleScroll();
  expect(loadMoreMessages).toHaveBeenCalledOnce();
  // The reader moves while the RPC is pending; unrelated height below the
  // viewport changes too. Only the inserted row should offset the reader.
  body.scrollTop = 80;
  messageViewport.handleScroll();
  extraHeight = 200;
  render([row("older"), ...current]);
  expect(body.querySelector(".agent-conversation__messages")).toBe(list);
  expect(list.children[1]).toBe(first);
  expect(body.scrollTop).toBe(180);
  controller.dispose();
});


it.each(["missing", "extra", "duplicate"])("repairs a %s DOM row without remounting the history list", (damage) => {
  const { body, controller } = createController("claudecode");
  const row = (id: string) => ({ id, role: "assistant" as const, content: id,
    timestamp: "2026-01-01T00:00:00Z", isCompleted: true });
  const current = [row("first"), row("second"), row("third")];
  const render = (messages: typeof current) => controller.render({
    messages, isLoading: false, shouldRenderMessages: true,
  });
  render(current);
  const list = body.querySelector(".agent-conversation__messages")!;
  const first = list.children[0];
  const second = list.children[1];
  const third = list.children[2];
  if (damage === "missing") list.children[0].remove();
  if (damage === "extra") list.prepend(document.createElement("div"));
  if (damage === "duplicate") list.prepend(list.children[0].cloneNode(true));
  render([row("older"), ...current]);
  expect(body.querySelector(".agent-conversation__messages")).toBe(list);
  expect(list.children).toHaveLength(4);
  if (damage !== "missing") expect(list.children[1]).toBe(first);
  expect(list.children[2]).toBe(second);
  expect(list.children[3]).toBe(third);
  expect(body.querySelector(".agent-conversation__skeleton")).toBeNull();
  controller.dispose();
});

it("keeps existing rows mounted when incoming history contains duplicate render keys", () => {
  const { body, controller } = createController("pi");
  const current = { id: "current", role: "assistant" as const, content: "current", timestamp: "2026-01-01T00:00:00Z" };
  const older = { ...current, id: "older", renderKey: "older-stable", content: "older" };
  const render = (messages: import("@/types").ChatMessage[]) => controller.render({
    messages, isLoading: false, shouldRenderMessages: true,
  });
  render([current]);
  const list = body.querySelector(".agent-conversation__messages")!;
  const retained = list.children[0];
  render([older, { ...older, id: "older-alias" }, current]);
  expect(body.querySelector(".agent-conversation__messages")).toBe(list);
  expect(list.children).toHaveLength(2);
  expect(list.children[1]).toBe(retained);
  controller.dispose();
});


it.each(["assistant", "tool"] as const)("retains a patched %s row through a later history prepend", (role) => {
  const { body, controller } = createController("claudecode");
  const prefix = { id: "user", role: "user" as const, content: "prompt", timestamp: "2026-01-01T00:00:00Z" };
  const tail = { ...prefix, id: "tail", role, content: "initial", toolCallId: role === "tool" ? "call" : undefined };
  const updated = { ...tail, content: "updated" };
  const render = (messages: import("@/types").ChatMessage[]) => controller.render({
    messages, isLoading: false, shouldRenderMessages: true,
  });
  render([prefix, tail]);
  const list = body.querySelector(".agent-conversation__messages")!;
  const tailElement = list.lastElementChild;
  render([prefix, updated]);
  expect(list.lastElementChild).toBe(tailElement);
  render([{ ...prefix, id: "older", content: "older" }, prefix, updated]);
  expect(body.querySelector(".agent-conversation__messages")).toBe(list);
  expect(list.lastElementChild).toBe(tailElement);
  controller.dispose();
});
