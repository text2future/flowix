import { expect, it } from 'vitest';
import {
  reportWorkspaceHeaderScrolled,
  clearWorkspaceHeaderScrolled,
  getWorkspaceHeaderScrolled,
} from './workspace-header-store';

it('isolates scroll state by host and rejects cleanup from a replaced owner', () => {
  const first = {}, replacement = {};
  try {
    reportWorkspaceHeaderScrolled('column-1', first, true);
    expect(getWorkspaceHeaderScrolled('column-2')).toBe(false);
    reportWorkspaceHeaderScrolled('column-1', replacement, true);
    clearWorkspaceHeaderScrolled('column-1', first);
    expect(getWorkspaceHeaderScrolled('column-1')).toBe(true);
    clearWorkspaceHeaderScrolled('column-1', replacement);
    expect(getWorkspaceHeaderScrolled('column-1')).toBe(false);
  } finally {
    clearWorkspaceHeaderScrolled('column-1', replacement);
  }
});
