import { describe, expect, it } from 'vitest';
import { removeEmbeddedThreadCardsFromMarkdown } from './remove-embedded-thread-cards';

describe('removeEmbeddedThreadCardsFromMarkdown', () => {
  it('removes the current marker while preserving surrounding Markdown and identity', () => {
    const metadata = JSON.stringify({
      version: 1,
      instanceId: 'instance-1',
      threadId: 'thread-1',
      agentType: 'codex',
      title: 'Planning',
    });

    expect(removeEmbeddedThreadCardsFromMarkdown(
      `Before\n\n<!-- flowix:agent-thread-card ${metadata} -->\n\nAfter`,
    )).toEqual({
      content: 'Before\n\nAfter',
      cards: [{
        instanceId: 'instance-1',
        threadId: 'thread-1',
        agentType: 'codex',
        title: 'Planning',
      }],
    });
  });

  it('removes both legacy block and inline forms', () => {
    const block = [
      'Before',
      '',
      ':::agent-thread-card threadId="thread-block" agentType="pi"',
      'old card payload',
      ':::',
      '',
      'Middle',
      '',
      '::agent-thread-card{threadId="thread-inline" agentType="codex"}',
      '',
      'After',
    ].join('\n');

    expect(removeEmbeddedThreadCardsFromMarkdown(block)).toEqual({
      content: 'Before\n\nMiddle\n\nAfter',
      cards: [
        { instanceId: null, threadId: 'thread-block', agentType: 'pi', title: '' },
        { instanceId: null, threadId: 'thread-inline', agentType: 'codex', title: '' },
      ],
    });
  });

  it('removes malformed current markers without discarding adjacent prose', () => {
    expect(removeEmbeddedThreadCardsFromMarkdown(
      'Before\n\n<!-- flowix:agent-thread-card {broken} -->\n\nAfter',
    )).toEqual({ content: 'Before\n\nAfter', cards: [] });
  });

  it('preserves card-looking examples inside fenced code blocks', () => {
    const example = [
      'Before',
      '',
      '```markdown',
      '<!-- flowix:agent-thread-card {"threadId":"example"} -->',
      ':::agent-thread-card threadId="example"',
      '::agent-thread-card{threadId="example"}',
      '```',
      '',
      'After',
    ].join('\n');

    expect(removeEmbeddedThreadCardsFromMarkdown(example)).toEqual({
      content: example,
      cards: [],
    });
  });
});
