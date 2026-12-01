import { describe, expect, it } from 'vitest';

import { resolveActiveConversationInstanceId } from './active-conversation-api';

describe('active agent conversation resolution', () => {
  it('follows the conversation in layout column index 1', () => {
    expect(resolveActiveConversationInstanceId({
      index1InstanceId: 'conversation-index-1',
      index1Visible: true,
    })).toBe('conversation-index-1');
  });

  it('does not select a conversation from a hidden column', () => {
    expect(resolveActiveConversationInstanceId({
      index1InstanceId: 'conversation-index-1',
      index1Visible: false,
    })).toBeNull();
  });

  it('reports nothing when column index 1 does not show a conversation', () => {
    expect(resolveActiveConversationInstanceId({
      index1InstanceId: null, index1Visible: true,
    })).toBeNull();
  });
});
