import { createRng } from '@theogony/core';
import { describe, expect, it } from 'vitest';
import { createApiKeyProvider } from '../src/providers/apikey.js';
import { DEFAULT_MODEL_MAP, resolveModel } from '../src/providers/models.js';
import { createProvider } from '../src/providers/registry.js';
import { bareToolName, createSubscriptionProvider } from '../src/providers/subscription.js';

const rng = createRng('providers-test');

// These providers hit real network/subprocesses in `complete()`. Per the Task 9 brief, no unit
// test may exercise that — only `kind` is asserted here. Real verification is
// packages/engine/test-live/subscription.live.test.ts, gated on THEOGONY_LIVE=1.

describe('createSubscriptionProvider', () => {
  it('has kind "subscription"', () => {
    const provider = createSubscriptionProvider({ modelMap: { standard: 'claude-sonnet-5' } });
    expect(provider.kind).toBe('subscription');
  });

  it('strips the mcp server prefix off tool_use names', () => {
    expect(bareToolName('mcp__theogony__bless')).toBe('bless');
  });

  it('leaves an unprefixed tool name alone', () => {
    expect(bareToolName('bless')).toBe('bless');
  });
});

describe('createApiKeyProvider', () => {
  it('has kind "apikey"', () => {
    const provider = createApiKeyProvider({
      apiKey: 'sk-test-not-a-real-key',
      modelMap: { standard: 'claude-sonnet-5' },
    });
    expect(provider.kind).toBe('apikey');
  });
});

describe('registry createProvider', () => {
  it("builds a 'subscription' provider from config", () => {
    const provider = createProvider({ kind: 'subscription', modelMap: {} }, rng);
    expect(provider.kind).toBe('subscription');
  });

  it("builds an 'apikey' provider from config", () => {
    const provider = createProvider({ kind: 'apikey', apiKey: 'sk-test', modelMap: {} }, rng);
    expect(provider.kind).toBe('apikey');
  });

  it('defaults the model map so scenario tiers resolve to real model ids', () => {
    expect(DEFAULT_MODEL_MAP.best).toMatch(/^claude-/);
    expect(resolveModel(DEFAULT_MODEL_MAP, 'best')).toBe(DEFAULT_MODEL_MAP.best);
  });

  it("throws for 'apikey' with no apiKey", () => {
    expect(() => createProvider({ kind: 'apikey' }, rng)).toThrow(/apiKey/);
  });
});
