import { describe, expect, it } from 'vitest';
import { DEFAULT_MODEL, DEFAULT_MODEL_MAP, resolveModel } from '../src/providers/models.js';

describe('resolveModel', () => {
  it('resolves every tier the shipped scenarios use', () => {
    for (const tier of ['default', 'standard', 'best', 'narrator']) {
      expect(resolveModel(DEFAULT_MODEL_MAP, tier)).toMatch(/^claude-/);
    }
  });

  it('prefers an explicit mapping over the default', () => {
    expect(resolveModel({ ...DEFAULT_MODEL_MAP, best: 'claude-haiku-4-5-20251001' }, 'best')).toBe(
      'claude-haiku-4-5-20251001',
    );
  });

  it('falls back to the default model for an unmapped tier', () => {
    expect(resolveModel(DEFAULT_MODEL_MAP, 'divine')).toBe(DEFAULT_MODEL);
  });

  it('passes a literal model id straight through', () => {
    expect(resolveModel({}, 'claude-opus-5')).toBe('claude-opus-5');
  });
});
