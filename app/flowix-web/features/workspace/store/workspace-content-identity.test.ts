import { describe, expect, it } from 'vitest';
import { canonicalUrl, contentIdentityKey } from './workspace-content-identity';

describe('workspace content identity', () => {
  it('identifies a collection independently of its selected view', () => {
    const collection = { kind: 'collection' as const, notebookId: 'book', collectionId: 'table' };
    expect(contentIdentityKey({ ...collection, viewId: 'a' })).toBe(contentIdentityKey({ ...collection, viewId: 'b' }));
    expect(contentIdentityKey({ ...collection, viewId: 'a' })).not.toBe(contentIdentityKey({ ...collection, collectionId: 'other', viewId: 'a' }));
  });
  it('normalizes web URLs without collapsing the scheme separator', () => {
    expect(canonicalUrl('  HTTPS://Example.com/docs  ')).toBe('https://example.com/docs');
    expect(contentIdentityKey({ kind: 'web', url: 'https://example.com/docs' })).toBe(
      'web:https://example.com/docs',
    );
  });

  it('restores the notebook list and maps obsolete item URLs back to it', () => {
    const list = 'flowix://todos?notebook=nb%20one';
    expect(canonicalUrl(list)).toBe(list);
    expect(canonicalUrl('flowix://todos?item=abcdefghijkl&notebook=nb%20one')).toBe(list);
    expect(contentIdentityKey({ kind: 'web', url: list })).toBe(`web:${list}`);
    expect(canonicalUrl('flowix://todos?item=abcdefghijkl')).toBeNull();
    expect(canonicalUrl('flowix://other?notebook=nb')).toBeNull();
  });

  it('uses the same path identity for notebook notes and external files', () => {
    expect(contentIdentityKey({ kind: 'external', path: '/notes/same-id.md' })).toBe(
      'file:/notes/same-id.md',
    );
    expect(contentIdentityKey({ kind: 'media', path: '/notes/same-id.md' })).toBe(
      'file:/notes/same-id.md',
    );
  });
});
