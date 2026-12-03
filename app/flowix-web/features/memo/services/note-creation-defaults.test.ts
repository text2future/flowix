import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getPropertyPresets: vi.fn() }));

vi.mock('@features/properties/public/preset-api', () => ({
  getPropertyPresets: mocks.getPropertyPresets,
}));

import { appendTodoSeed, conditionWithColor, creationDefaultsFromCondition } from './note-creation-defaults';

describe('note creation defaults from the active filter', () => {
  beforeEach(() => {
    mocks.getPropertyPresets.mockReset().mockReturnValue([
      { id: 'status-field', key: 'status', type: 'Text' },
      { id: 'score-field', key: 'score', type: 'Number' },
      { id: 'flag-field', key: 'flag', type: 'Boolean' },
      { id: 'labels-field', key: 'labels', type: 'MultiSelect' },
    ]);
  });

  it('writes equality and contains rules on writable properties', () => {
    const defaults = creationDefaultsFromCondition({
      property_conditions: [
        { field_id: 'status-field', operator: 'equals', value: ' ready ' },
        { field_id: 'score-field', operator: 'contains', value: '42' },
        { field_id: 'labels-field', operator: 'equals', value: 'urgent' },
        { field_id: 'flag-field', operator: 'equals', value: 'true' },
      ],
    });
    expect(defaults.properties).toEqual({
      status: 'ready', score: 42, labels: ['urgent'], flag: true,
    });
    expect(defaults.types).toEqual({
      status: 'Text', score: 'Number', labels: 'MultiSelect', flag: 'Boolean',
    });
  });

  it('ignores derived fields, ordered rules and unusable values', () => {
    const defaults = creationDefaultsFromCondition({
      property_conditions: [
        { field_id: '__note_created_at__', operator: 'equals', value: '2026-01-01' },
        { field_id: '__note_filename__', operator: 'equals', value: 'release' },
        { field_id: 'path', operator: 'contains', value: 'projects' },
        { field_id: 'score-field', operator: 'gt', value: '5' },
        { field_id: 'score-field', operator: 'equals', value: 'not-a-number' },
        { field_id: 'status-field', operator: 'equals', value: '   ' },
      ],
    });
    expect(defaults).toEqual({ properties: {}, types: {} });
  });

  it('resolves legacy table ids to their property key', () => {
    const defaults = creationDefaultsFromCondition({
      property_conditions: [
        { field_id: '__note_status__', operator: 'equals', value: 'draft' },
      ],
    });
    expect(defaults.properties).toEqual({ status: 'draft' });
  });

  it('treats the color filter as the flowix_colors property', () => {
    const condition = conditionWithColor(
      { property_conditions: [{ field_id: 'status-field', operator: 'equals', value: 'ready' }] },
      'red',
    );
    expect(condition?.property_conditions).toHaveLength(2);
    expect(creationDefaultsFromCondition(condition)).toEqual({
      properties: { status: 'ready', flowix_colors: ['red'] },
      types: { status: 'Text', flowix_colors: 'Color' },
    });
  });

  it('keeps the condition untouched without a color', () => {
    const base = {
      property_conditions: [{ field_id: 'status-field', operator: 'equals' as const, value: 'ready' }],
    };
    expect(conditionWithColor(base, null)).toBe(base);
    expect(conditionWithColor(null, null)).toBeNull();
  });

  it('returns empty defaults without conditions', () => {
    expect(creationDefaultsFromCondition(null)).toEqual({ properties: {}, types: {} });
    expect(creationDefaultsFromCondition({ property_conditions: [] })).toEqual({ properties: {}, types: {} });
  });

  it('appends the seed todo to empty and non-empty bodies', () => {
    expect(appendTodoSeed('')).toBe('- [ ] Todo item\n');
    expect(appendTodoSeed('---\ntitle: x\n---\n')).toBe('---\ntitle: x\n---\n\n- [ ] Todo item\n');
    expect(appendTodoSeed('body\n\n  ')).toBe('body\n\n- [ ] Todo item\n');
  });
});
