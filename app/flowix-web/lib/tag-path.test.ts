import { describe, expect, it } from 'vitest';

import vectors from '../../flowix-core/src/memo_file/derivation/tag_color_test_vectors.json';
import { isValidTagPath, isValidTagPathQuery } from './tag-path';

describe('tag path grammar', () => {
  it('accepts hyphens and underscores inside tag segments', () => {
    expect(isValidTagPath('Long-Term-Task')).toBe(true);
    expect(isValidTagPath('long_term_task')).toBe(true);
    expect(isValidTagPath('project_one/phase-2')).toBe(true);
  });

  it('still rejects unsupported punctuation and punctuation-only segments', () => {
    expect(isValidTagPath('long.term')).toBe(false);
    expect(isValidTagPath('---')).toBe(false);
    expect(isValidTagPath('project/___')).toBe(false);
  });

  it('keeps incomplete hyphenated and hierarchical mention queries typeable', () => {
    expect(isValidTagPathQuery('')).toBe(true);
    expect(isValidTagPathQuery('-')).toBe(true);
    expect(isValidTagPathQuery('project/')).toBe(true);
    expect(isValidTagPathQuery('project/phase_')).toBe(true);
    expect(isValidTagPathQuery('project.phase')).toBe(false);
  });

  it('excludes hex color values with the same vectors as flowix-core', () => {
    for (const value of vectors.excluded) {
      expect(isValidTagPath(value), `${value} should be excluded`).toBe(false);
      expect(isValidTagPathQuery(value), `${value} should be excluded in queries`).toBe(false);
    }
    for (const value of vectors.kept) {
      expect(isValidTagPath(value), `${value} should stay a valid tag`).toBe(true);
    }
  });
});
