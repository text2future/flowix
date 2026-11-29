import { createRoot } from 'react-dom/client';

import {
  AgentConversationMessagesController,
  type AgentConversationMessagesControllerOptions,
} from './messages-controller';
import {
  ComposerController,
  type ComposerControllerOptions,
} from '@features/agent/conversation/ui/composer';

type SurfaceMessageOptions = Omit<
  AgentConversationMessagesControllerOptions,
  'dom' | 'body' | 'loadingIndicator'
>;
type SurfaceComposerOptions = Omit<
  ComposerControllerOptions,
  'input' | 'composer' | 'sendButtonRoot' | 'initialDraft'
>;

/**
 * Owns the message and composer lifecycles for a standalone conversation.
 * The host component supplies the DOM and conversation-specific callbacks.
 */
export class AgentConversationSurfaceController {
  readonly messages: AgentConversationMessagesController;
  readonly composer: ComposerController;
  private readonly body: HTMLElement;
  private readonly input: HTMLDivElement;

  constructor(options: {
    body: HTMLElement;
    loadingIndicator: HTMLDivElement;
    composer: HTMLElement;
    input: HTMLDivElement;
    inputDraft: string;
    sendButtonMount: HTMLSpanElement;
    messageOptions: SurfaceMessageOptions;
    composerOptions: SurfaceComposerOptions;
  }) {
    this.body = options.body;
    this.input = options.input;
    this.messages = new AgentConversationMessagesController({
      body: options.body,
      loadingIndicator: options.loadingIndicator,
      ...options.messageOptions,
    });
    this.composer = new ComposerController({
      input: options.input,
      composer: options.composer,
      initialDraft: options.inputDraft,
      sendButtonRoot: createRoot(options.sendButtonMount),
      ...options.composerOptions,
    });
    this.body.addEventListener('pointerdown', this.blurComposerOnMessagePointerDown, true);
  }

  private readonly blurComposerOnMessagePointerDown = (event: PointerEvent): void => {
    if (event.button === 0 && document.activeElement === this.input) {
      this.input.blur();
    }
  };

  dispose(): void {
    this.body.removeEventListener('pointerdown', this.blurComposerOnMessagePointerDown, true);
    this.messages.dispose();
    this.composer.dispose();
  }
}
