import { Editor } from "@tiptap/core";
import Document from "@tiptap/extension-document";
import HardBreak from "@tiptap/extension-hard-break";
import Paragraph from "@tiptap/extension-paragraph";
import Text from "@tiptap/extension-text";
import { UndoRedo } from "@tiptap/extensions/undo-redo";
import { Markdown } from "@tiptap/markdown";
import { pushHandler } from "@/lib/shortcuts/handler-registry";
import { isImeKeyboardEvent } from "@/lib/input-method";

import { selectComposerSubmissionState, type ComposerRuntimeState, type ComposerSubmissionState } from "./composer-submission-state";
import { getPersistableInputDraft } from "@features/agent/conversation/ui/composer/composer-draft";
import type { ComposerDraftController } from "@features/agent/conversation/ui/composer/composer-draft-controller";
import { renderAgentConversationSendButton } from "@features/agent/conversation/ui/composer/send-button-renderer";
import { ComposerSlashCommandController } from "@features/agent/conversation/ui/composer/composer-slash-command-controller";
import {
  ComposerSlashToken,
  composerSlashMarkdownToPrompt,
} from "@features/agent/conversation/ui/composer/composer-slash-token";
import {
  ComposerSkillToken,
  composerSkillMarkdownToPrompt,
} from "@features/agent/conversation/ui/composer/composer-skill-token";
import {
  ComposerFolderToken,
  composerFolderMarkdownToPrompt,
  insertComposerFolderToken,
} from "@features/agent/conversation/ui/composer/composer-folder-token";
import { buildCollectionAgentReferenceMetadata } from '@features/collection/public/agent-reference-api';
import type { AgentConversationReference } from '@features/agent/model/conversation-reference';
import {
  ComposerFolderController,
  type ComposerFolderReference,
} from "@features/agent/conversation/ui/composer/composer-folder-controller";
import {
  queryMentionNotes,
  type MentionNoteItem,
} from "@features/editor/public/mention-data-api";
import type {
  ComposerSlashCommand,
  ComposerSlashSkill,
} from "@features/agent/conversation/ui/composer/composer-slash-command-controller";
import type { AgentTypeKey } from "@/types/agent";
import { getDocumentResourceSnapshot } from "@features/document/public/resource-context";
import { ComposerNoteReference, normalizeNoteReferenceDocument } from "@features/editor/extensions/note-link";
import { ComposerStableCaret } from "@features/editor/extensions/stable-caret/stable-caret";
import { ImeEnterGuard } from "@features/editor/public/ime-enter-guard-api";
import {
  ComposerAttachmentToken,
  composerAttachmentMarkdownToDisplay,
  composerAttachmentMarkdownToPrompt,
} from "./composer-attachment-token";
import { ComposerInlineAtomCaret } from "./composer-inline-atom-caret";
import type { MemoRef } from "@features/agent/conversation/ui/note/note-picker-controller";
import type { Root } from "react-dom/client";

// Chromium/WebKit can expose modified cursor-navigation keys as a text input
// containing an ASCII control character (for example Ctrl+Right may arrive as
// U+001C in a Tauri WebView). These characters are never useful in an agent
// prompt and otherwise become real ProseMirror text nodes.
const composerControlCharacterPattern = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const composerControlCharacterGlobalPattern = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function removeComposerControlCharacters(value: string): string {
  return value.replace(composerControlCharacterGlobalPattern, "");
}

export interface ComposerControllerOptions {
  input: HTMLDivElement;
  composer: HTMLElement;
  initialDraft: string;
  draft: ComposerDraftController;
  sendButtonRoot: Root;
  inputDraftMaxChars: number;
  getCurrentInputDraft: () => string;
  getUserHistoryMessages: () => string[];
  getSendLabel: (label: ComposerSubmissionState["label"]) => string;
  getRuntimeState: () => ComposerRuntimeState;
  getHasAttachments: () => boolean;
  getHasPendingAttachments: () => boolean;
  getNoteNotebookId?: () => string | null;
  agentType?: AgentTypeKey;
  getSkillsScopeId?: () => string | undefined;
  listDshSkills?: () => Promise<readonly ComposerSlashSkill[]>;
  listCodexSkills?: () => Promise<readonly ComposerSlashSkill[]>;
  listPiSkills?: () => Promise<readonly ComposerSlashSkill[]>;
  listFolders?: () => readonly ComposerFolderReference[];
  folderGroupLabel?: string;
  listNotes?: (query: string) => Promise<readonly MentionNoteItem[]>;
  noteGroupLabel?: string;
  noteEmptyLabel?: string;
  noteErrorLabel?: string;
  onModelSelect?: () => void;
  onPermissionSelect?: () => void;
  onDirectCommand?: (command: ComposerSlashCommand) => void;
  submit: () => void;
  stop: () => void;
}

/** Rich text composer used by standalone agent conversations. */
export class ComposerController {
  private readonly input: HTMLDivElement;
  private readonly composer: HTMLElement;
  private readonly editor: Editor;
  private readonly draft: ComposerDraftController;
  private readonly sendButtonRoot: Root;
  private readonly inputDraftMaxChars: number;
  private readonly getCurrentInputDraft: () => string;
  private readonly getUserHistoryMessages: () => string[];
  private readonly getSendLabel: ComposerControllerOptions["getSendLabel"];
  private readonly getRuntimeState: ComposerControllerOptions["getRuntimeState"];
  private readonly getHasAttachments: () => boolean;
  private readonly getHasPendingAttachments: () => boolean;
  private readonly submit: () => void;
  private readonly stop: () => void;
  private readonly slashCommands: ComposerSlashCommandController;
  private readonly folderReferences: ComposerFolderController;
  private readonly removeSelectAllHandler: () => void;
  private readonly removeUndoHandler: () => void;
  private readonly removeRedoHandler: () => void;

  private isComposing = false;
  private historyCursor: number | null = null;
  private preNavDraft: string | null = null;
  private disposed = false;
  private suppressUpdates = true;
  private scrollSelectionFrame: number | null = null;

  constructor(options: ComposerControllerOptions) {
    this.input = options.input;
    this.composer = options.composer;
    this.draft = options.draft;
    this.sendButtonRoot = options.sendButtonRoot;
    this.inputDraftMaxChars = options.inputDraftMaxChars;
    this.getCurrentInputDraft = options.getCurrentInputDraft;
    this.getUserHistoryMessages = options.getUserHistoryMessages;
    this.getSendLabel = options.getSendLabel;
    this.getRuntimeState = options.getRuntimeState;
    this.getHasAttachments = options.getHasAttachments;
    this.getHasPendingAttachments = options.getHasPendingAttachments;
    this.submit = options.submit;
    this.stop = options.stop;

    let removeSlashToken: (() => void) | undefined;
    this.editor = new Editor({
      // Use the factory's div as ProseMirror's actual mount node. Passing the
      // element directly would make Tiptap append a second `.ProseMirror`
      // child, which complicates focus, sizing, and the shared DOM contract.
      element: { mount: this.input },
      extensions: [
        ImeEnterGuard,
        Document,
        Paragraph,
        Text,
        HardBreak,
        UndoRedo,
        ComposerStableCaret,
        ComposerInlineAtomCaret,
        Markdown.configure({
          markedOptions: { gfm: true, breaks: true },
        }),
        ComposerNoteReference,
        ComposerSkillToken,
        ComposerFolderToken,
        ComposerAttachmentToken,
        ComposerSlashToken.configure({
          onRemove: () => removeSlashToken?.(),
        }),
      ],
      content: options.initialDraft || "",
      contentType: "markdown",
      editorProps: {
        attributes: {
          class: "agent-composer__input-content",
          spellcheck: "true",
          "aria-label": this.input.dataset.placeholder ?? "",
        },
        clipboardTextSerializer(content) {
          return content.content.textBetween(0, content.content.size, "\n", "");
        },
        transformPastedText: (text) => removeComposerControlCharacters(text),
        // Fallback for WebViews that skip beforeinput but still forward the
        // resulting text through ProseMirror's text-input hook.
        handleTextInput: (_view, _from, _to, text) =>
          composerControlCharacterPattern.test(text),
      },
      onUpdate: () => this.handleEditorUpdate(),
    });

    // When an existing mount element is passed to Tiptap, it replaces the
    // element's class attribute with its own `tiptap ProseMirror` classes.
    // Restore the composer-owned hooks after initialization so document
    // editor styles can explicitly exclude this nested editor.
    this.input.classList.add(
      "agent-composer__input",
      "agent-composer__input-content",
    );

    this.slashCommands = new ComposerSlashCommandController({
      editor: this.editor,
      input: this.input,
      composer: this.composer,
      agentType: options.agentType,
      getSkillsScopeId: options.getSkillsScopeId,
      listDshSkills: options.listDshSkills,
      listCodexSkills: options.listCodexSkills,
      listPiSkills: options.listPiSkills,
      onModelSelect: options.onModelSelect,
      onPermissionSelect: options.onPermissionSelect,
      onDirectCommand: options.onDirectCommand,
      canExecuteCommand: (command) => selectComposerSubmissionState({
        ...this.getRuntimeState(), prompt: `/${command.name}`, kind: "command",
        hasAttachments: command.execution !== "host-action" && this.getHasAttachments(),
        hasPendingAttachments: this.getHasPendingAttachments(),
      }).canSubmit,
      onCommandChange: () => this.handleEditorUpdate(),
      focusInput: () => this.focus(),
    });
    this.folderReferences = new ComposerFolderController({
      editor: this.editor,
      input: this.input,
      composer: this.composer,
      listFolders: options.listFolders ?? (() => []),
      groupLabel: options.folderGroupLabel,
      listNotes: options.listNotes ?? ((query) => queryMentionNotes(query, options.getNoteNotebookId?.())),
      noteGroupLabel: options.noteGroupLabel,
      noteEmptyLabel: options.noteEmptyLabel,
      noteErrorLabel: options.noteErrorLabel,
      onChange: () => this.handleEditorUpdate(),
      focusInput: () => this.focus(),
    });
    removeSlashToken = () => this.slashCommands.removeSelectedToken();

    // macOS routes Cmd+A / Cmd+Z / Cmd+Shift+Z through the native menu, which
    // consumes the accelerators before either the DOM keymap or ProseMirror's
    // own UndoRedo keymap can see them. The native edit-menu bridge forwards
    // those menu events to the shared action registry, so the composer must
    // publish its own handlers for each command — mirroring the document and
    // code editors. Without the undo/redo handlers the forwarded events
    // dead-end and the composer silently ignores Cmd+Z / Cmd+Shift+Z, even
    // though the editor carries the UndoRedo extension. Each handler stays
    // scoped to the focused composer so an unfocused composer never claims the
    // command from the surrounding document editor.
    const isComposerFocused = (): boolean =>
      !this.disposed && !this.editor.isDestroyed && this.editor.view.hasFocus();
    this.removeSelectAllHandler = pushHandler(
      "editor.selectAll",
      () => this.editor.commands.selectAll(),
      { isActive: isComposerFocused },
    );
    this.removeUndoHandler = pushHandler(
      "editor.undo",
      () => this.editor.commands.undo(),
      { isActive: isComposerFocused },
    );
    this.removeRedoHandler = pushHandler(
      "editor.redo",
      () => this.editor.commands.redo(),
      { isActive: isComposerFocused },
    );

    // Capture before ProseMirror's own keymap so plain Enter submits without
    // first inserting an empty paragraph into the composer document.
    this.input.addEventListener("keydown", this.handleKeydown, true);
    this.composer.addEventListener("pointermove", this.handleComposerPointerMove);
    this.input.addEventListener("beforeinput", this.handleBeforeInput, true);
    this.input.addEventListener("compositionstart", this.handleCompositionStart);
    this.input.addEventListener("compositionend", this.handleCompositionEnd);
    this.input.addEventListener("focus", this.handleFocus);
    this.input.addEventListener("blur", this.handleBlur);
    this.editor.on("selectionUpdate", this.handleSelectionUpdate);

    this.suppressUpdates = false;
    this.updateMultiLineState();
  }

  get editorInstance(): Editor {
    return this.editor;
  }

  getPrompt(): string {
    if (this.editor.isDestroyed) return "";
    // A plain composer newline is represented internally as a ProseMirror
    // hardBreak. Markdown serializes that node as `  \n`; the agent protocol
    // should receive the same newline the user entered, without Markdown's
    // visual line-break marker becoming part of the prompt.
    return composerAttachmentMarkdownToPrompt(this.getSerializedAgentContent())
      .replace(/ {2}\n/g, "\n");
  }

  getDisplayContent(): string {
    if (this.editor.isDestroyed) return "";
    return composerAttachmentMarkdownToDisplay(this.getSerializedAgentContent())
      .replace(/ {2}\n/g, "\n");
  }

  private getSerializedAgentContent(): string {
    return composerFolderMarkdownToPrompt(
      composerSkillMarkdownToPrompt(composerSlashMarkdownToPrompt(this.getAgentMarkdown())),
    );
  }

  /** Keep the editor's saved draft format while sending note references as Markdown links. */
  private getAgentMarkdown(): string {
    const document = normalizeNoteReferenceDocument(this.editor.getJSON(), {
      ...getDocumentResourceSnapshot(), documentPath: '',
    }, { forceMarkdownLinks: true, mentionLabels: true });
    return this.editor.markdown?.serialize(document) ?? this.getDraftMarkdown();
  }

  getInputElement(): HTMLDivElement {
    return this.input;
  }

  focus(): void {
    if (this.disposed || this.editor.isDestroyed) return;
    this.editor.commands.focus(null, { scrollIntoView: false });
    // Tiptap's focus command schedules its final view focus in an animation
    // frame. Focus the current view synchronously as well so a click on the
    // expanded/fullscreen input row is ready for the very next keystroke.
    this.editor.view.focus();
  }

  persistInputDraft(value: string = this.getDraftMarkdown()): void {
    const { nextDraft, oversizedDomValue } = getPersistableInputDraft(
      value,
      this.inputDraftMaxChars,
    );
    this.draft.setOversizedValue(oversizedDomValue);
    if (nextDraft === this.getCurrentInputDraft()) return;
    this.draft.schedule(nextDraft);
  }

  flushPendingDraft(): void {
    this.draft.flush();
  }

  clearDraft(): void {
    this.draft.clear();
  }

  clear(): void {
    if (this.editor.isDestroyed) return;
    this.disableComposerHoverUntilPointerMove();
    this.editor
      .chain()
      .setContent("", { contentType: "markdown", emitUpdate: false })
      .focus(null, { scrollIntoView: false })
      .run();
    this.updateMultiLineState();
  }

  resetHistoryNavigation(): void {
    this.historyCursor = null;
    this.preNavDraft = null;
  }

  setHistoryValue(
    content: string,
    options: { persistDraft?: boolean } = {},
  ): void {
    if (this.editor.isDestroyed) return;
    this.disableComposerHoverUntilPointerMove();
    this.editor
      .chain()
      .setContent(content, { contentType: "markdown", emitUpdate: false })
      .focus("end", { scrollIntoView: false })
      .run();
    // setContent intentionally suppresses editor updates for history navigation;
    // keep inline attachments in sync with the newly loaded draft explicitly.
    if (options.persistDraft) this.persistInputDraft(content);
    this.updateMultiLineState();
  }

  selectSkill(skill: ComposerSlashSkill): void {
    if (this.disposed || this.editor.isDestroyed || !skill.name.trim()) return;
    this.slashCommands.selectSkill(skill);
  }

  openSlashMenu(): void {
    if (this.disposed || this.editor.isDestroyed) return;
    this.slashCommands.openSlashMenu();
  }

  insertMemoReference(ref: MemoRef): void {
    if (this.editor.isDestroyed || !ref.notebookId || !ref.relativePath) return;

    const { selection, doc } = this.editor.state;
    const from = selection.from;
    const to = selection.to;
    const before = from > 0 ? doc.textBetween(from - 1, from, "\n", "\n") : "";
    const after = to < doc.content.size
      ? doc.textBetween(to, to + 1, "\n", "\n")
      : "";
    const content: Array<Record<string, unknown>> = [];

    if (before && !/\s/.test(before)) content.push({ type: "text", text: " " });
    content.push({
      type: "noteReference",
      attrs: {
        notebookId: ref.notebookId,
        relativePath: ref.relativePath,
        notebookName: "",
        title: ref.title || ref.filename,
        originalPath: null,
        stale: false,
      },
    });
    if (after && !/\s/.test(after)) content.push({ type: "text", text: " " });

    this.editor
      .chain()
      .focus(null, { scrollIntoView: false })
      .insertContentAt({ from, to }, content)
      .run();
    this.resetHistoryNavigation();
    this.persistInputDraft();
    this.updateMultiLineState();
  }

  insertConversationReference(reference: AgentConversationReference): void {
    if (reference.kind === 'note') {
      this.insertMemoReference({
        notebookId: reference.notebookId,
        relativePath: reference.relativePath,
        filename: reference.filename,
        title: reference.title,
      });
      return;
    }

    if (this.editor.isDestroyed) return;
    if (reference.kind === 'file') {
      insertComposerFolderToken(this.editor, reference.path, reference.displayName, undefined, { kind: 'file' });
    } else {
      insertComposerFolderToken(this.editor, reference.collectionPath, reference.displayName, undefined, {
        kind: 'collection',
        collectionMetadata: buildCollectionAgentReferenceMetadata(reference),
      });
    }
    this.resetHistoryNavigation();
    this.persistInputDraft();
    this.updateMultiLineState();
  }

  updateMultiLineState(): void {
    const prompt = this.getPrompt();
    if (prompt === "") {
      this.composer.classList.remove("agent-composer--multi-line");
      this.setSendButtonState("");
      return;
    }

    const isMulti = this.input.scrollHeight > 30;
    this.composer.classList.toggle(
      "agent-composer--multi-line",
      isMulti,
    );
    this.setSendButtonState(prompt.trim());
  }

  setSendButtonState(inputValue: string = this.getPrompt().trim()): void {
    if (this.disposed) return;
    const state = selectComposerSubmissionState({
      ...this.getRuntimeState(), prompt: inputValue,
      hasAttachments: this.getHasAttachments(),
      hasPendingAttachments: this.getHasPendingAttachments(),
    });
    renderAgentConversationSendButton({
      root: this.sendButtonRoot,
      label: this.getSendLabel(state.label),
      wantStop: state.action === "stop",
      isRunning: state.action === "busy",
      disabled: state.disabled,
      onStop: () => {
        const current = this.getSubmissionState();
        if (!current.disabled && current.action === "stop") this.stop();
      },
      onSubmit: () => {
        if (this.getSubmissionState().canSubmit) this.submit();
      },
    });
  }

  private getSubmissionState(): ComposerSubmissionState {
    return selectComposerSubmissionState({
      ...this.getRuntimeState(), prompt: this.getPrompt(),
      hasAttachments: this.getHasAttachments(),
      hasPendingAttachments: this.getHasPendingAttachments(),
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.removeSelectAllHandler();
    this.removeUndoHandler();
    this.removeRedoHandler();
    this.input.removeEventListener("keydown", this.handleKeydown, true);
    this.composer.removeEventListener("pointermove", this.handleComposerPointerMove);
    this.input.removeEventListener("beforeinput", this.handleBeforeInput, true);
    this.input.removeEventListener("compositionstart", this.handleCompositionStart);
    this.input.removeEventListener("compositionend", this.handleCompositionEnd);
    this.input.removeEventListener("focus", this.handleFocus);
    this.input.removeEventListener("blur", this.handleBlur);
    this.editor.off("selectionUpdate", this.handleSelectionUpdate);
    this.slashCommands.dispose();
    this.folderReferences.dispose();
    if (this.scrollSelectionFrame !== null) {
      cancelAnimationFrame(this.scrollSelectionFrame);
      this.scrollSelectionFrame = null;
    }
    if (!this.editor.isDestroyed) this.editor.destroy();
    const root = this.sendButtonRoot;
    queueMicrotask(() => root.unmount());
  }

  private readonly handleEditorUpdate = (): void => {
    if (this.suppressUpdates || this.disposed) return;
    this.disableComposerHoverUntilPointerMove();
    if (!this.isCurrentHistoryEntryUnmodified()) this.resetHistoryNavigation();
    if (!this.isComposing) this.persistInputDraft();
    this.updateMultiLineState();
    this.scheduleScrollSelectionIntoView();
  };

  getDraftMarkdown(): string {
    const document = normalizeNoteReferenceDocument(this.editor.getJSON(), {
      ...getDocumentResourceSnapshot(), documentPath: '',
    });
    return this.editor.markdown?.serialize(document) ?? this.editor.getMarkdown();
  }

  private readonly handleSelectionUpdate = (): void => {
    if (!this.disposed) this.slashCommands.refresh();
  };

  private readonly handleComposerPointerMove = (event: PointerEvent): void => {
    // Re-arm CSS hover only after physical mouse movement. The OS can hide the
    // cursor while typing, but its stationary hit-test position remains active.
    if (event.pointerType !== "mouse") return;
    this.composer.classList.add("agent-composer--pointer-hover-ready");
  };

  private disableComposerHoverUntilPointerMove(): void {
    this.composer.classList.remove("agent-composer--pointer-hover-ready");
  }

  /**
   * Keep the caret visible when a hard break grows the editor past its
   * max-height. The editor height/class can change during the update, so wait
   * until the next frame before measuring the selection. Adjusting this
   * element's scrollTop directly avoids dispatching a second ProseMirror
   * transaction, which can leave a stale caret paint in WebViews.
   */
  private scheduleScrollSelectionIntoView(): void {
    if (this.disposed || this.editor.isDestroyed) return;

    if (this.scrollSelectionFrame !== null) {
      cancelAnimationFrame(this.scrollSelectionFrame);
    }

    this.scrollSelectionFrame = requestAnimationFrame(() => {
      this.scrollSelectionFrame = null;
      if (this.disposed || this.editor.isDestroyed) return;

      let top: number;
      let bottom: number;
      try {
        ({ top, bottom } = this.editor.view.coordsAtPos(
          this.editor.state.selection.head,
          1,
        ));
      } catch {
        // A hidden or jsdom-backed editor may not expose layout rectangles.
        // The editor remains usable; there is simply no geometry to adjust.
        return;
      }
      const inputRect = this.input.getBoundingClientRect();
      const selectionTop = top - inputRect.top + this.input.scrollTop;
      const selectionBottom = bottom - inputRect.top + this.input.scrollTop;
      const padding = 4;
      const visibleTop = this.input.scrollTop + padding;
      const visibleBottom =
        this.input.scrollTop + this.input.clientHeight - padding;

      if (selectionTop < visibleTop) {
        this.input.scrollTop = Math.max(0, selectionTop - padding);
      } else if (selectionBottom > visibleBottom) {
        this.input.scrollTop = Math.max(
          0,
          Math.min(
            this.input.scrollHeight - this.input.clientHeight,
            selectionBottom - this.input.clientHeight + padding,
          ),
        );
      }
    });
  }

  private readonly handleKeydown = (event: KeyboardEvent): void => {
    this.disableComposerHoverUntilPointerMove();
    if (isImeKeyboardEvent(event, this.isComposing)) return;

    // The composer is a nested contenteditable inside the document editor.
    // Horizontal cursor events belong to the nested composer, never to the
    // document editor around the card. At either text boundary WebKit may let
    // a repeated key escape the nested contenteditable and move focus to the
    // parent editor. The key cannot move the composer cursor any further at
    // that point, so cancelling its default action is intentional.
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      if (this.isAtComposerBoundary(event)) event.preventDefault();
      event.stopPropagation();
    }

    if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
      if (!this.shouldHandleHistoryKey(event.key)) return;
      event.preventDefault();
      this.navigateHistory(event.key === "ArrowUp" ? "up" : "down");
      return;
    }

    if (event.key !== "Enter" || event.shiftKey) return;
    event.preventDefault();
    if (this.getSubmissionState().canSubmit) this.submit();
  };

  private isAtComposerBoundary(event: KeyboardEvent): boolean {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return false;
    const { selection, doc } = this.editor.state;
    if (!selection.empty) return false;
    return event.key === "ArrowLeft"
      ? selection.from <= 1
      : selection.to >= doc.content.size - 1;
  }

  private readonly handleBeforeInput = (event: InputEvent): void => {
    if (this.isComposing || event.isComposing) return;
    if (
      event.inputType !== "insertText" &&
      event.inputType !== "insertReplacementText"
    ) {
      return;
    }

    const data = event.data;
    if (!data || !composerControlCharacterPattern.test(data)) return;

    // The event is cancelled even when data contains other characters:
    // browsers do not provide a portable way to replace beforeinput data without duplicating the
    // editor transaction, and control-character input is always accidental.
    event.preventDefault();
  };

  private readonly handleCompositionStart = (): void => {
    this.isComposing = true;
  };

  private readonly handleCompositionEnd = (): void => {
    this.isComposing = false;
    this.handleEditorUpdate();
  };

  private readonly handleFocus = (): void => {
    // The custom caret is painted from ProseMirror state, but the native IME
    // needs an actual DOM selection. Blur may have cleared it, and focusing
    // the empty surrounding composer does not place one via a mouse click.
    const selection = this.input.ownerDocument.getSelection();
    if (!selection?.anchorNode || !this.input.contains(selection.anchorNode)) {
      this.editor.view.focus();
    }
  };

  private readonly handleBlur = (): void => {
    // WebKit can leave a native caret visible after blur. Clear only this
    // composer's collapsed DOM selection so message text selection is preserved.
    const selection = this.input.ownerDocument.getSelection();
    if (selection?.isCollapsed && selection.anchorNode && this.input.contains(selection.anchorNode)) {
      selection.removeAllRanges();
    }
    this.flushPendingDraft();
  };

  private shouldHandleHistoryKey(key: string): boolean {
    const direction = key === "ArrowUp" ? "up" : "down";
    if (this.getUserHistoryMessages().length === 0) return false;
    if (!this.editor.state.selection.empty) return false;

    const { selection, doc } = this.editor.state;
    if (direction === "up") {
      return doc.textBetween(0, selection.from, "\n", "\n").indexOf("\n") === -1;
    }

    if (this.historyCursor === null) return false;
    return doc.textBetween(selection.to, doc.content.size, "\n", "\n").indexOf("\n") === -1;
  }

  private isCurrentHistoryEntryUnmodified(): boolean {
    if (this.historyCursor === null) return false;
    const messages = this.getUserHistoryMessages();
    return messages[this.historyCursor] === this.getPrompt();
  }

  private navigateHistory(direction: "up" | "down"): void {
    const messages = this.getUserHistoryMessages();
    if (messages.length === 0) return;

    if (direction === "up") {
      if (this.historyCursor === null && this.preNavDraft === null) {
        this.preNavDraft = this.getDraftMarkdown();
      }
      const next = this.historyCursor === null
        ? messages.length - 1
        : Math.max(0, this.historyCursor - 1);
      this.historyCursor = next;
      this.setHistoryValue(messages[next]);
      return;
    }

    if (this.historyCursor === null) return;
    const next = this.historyCursor + 1;
    if (next >= messages.length) {
      this.historyCursor = null;
      this.setHistoryValue(this.preNavDraft ?? "", { persistDraft: true });
      return;
    }
    this.historyCursor = next;
    this.setHistoryValue(messages[next]);
  }
}
