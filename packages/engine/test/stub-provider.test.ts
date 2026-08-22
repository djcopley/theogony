import type { ModelRequest } from '@theogony/core';
import { createRng } from '@theogony/core';
import { describe, expect, it } from 'vitest';
import { assertNoApiKey, createProvider } from '../src/providers/registry.js';
import { createStubProvider, parseMeta } from '../src/providers/stub.js';
import type { StubScript } from '../src/providers/stub.js';

const TOOL_DEFS = [
  { name: 'speak', description: 'say something', inputSchema: {} },
  { name: 'move', description: 'move to a place', inputSchema: {} },
];

function makeRequest(opts: {
  agent: string;
  tick: number;
  extraUserText?: string;
  toolDefs?: ModelRequest['toolDefs'];
}): ModelRequest {
  const metaLine = `[[meta agent=${opts.agent} tick=${opts.tick}]]`;
  const userText = opts.extraUserText ? `${opts.extraUserText}\n${metaLine}` : metaLine;
  return {
    system: 'You are a god.',
    messages: [{ role: 'user', content: userText }],
    model: 'stub',
    maxTokens: 100,
    toolDefs: opts.toolDefs ?? TOOL_DEFS,
  };
}

describe('parseMeta', () => {
  it('parses agent and tick from the last line of the last user message', () => {
    const req = makeRequest({ agent: 'zeus', tick: 3, extraUserText: 'Some narration here.' });
    expect(parseMeta(req)).toEqual({ agentId: 'zeus', tick: 3 });
  });

  it('throws when the meta line is missing', () => {
    const req: ModelRequest = {
      system: 'sys',
      messages: [{ role: 'user', content: 'no meta line here' }],
      model: 'stub',
      maxTokens: 10,
      toolDefs: [],
    };
    expect(() => parseMeta(req)).toThrow();
  });

  it('throws when there are no messages', () => {
    const req: ModelRequest = {
      system: 'sys',
      messages: [],
      model: 'stub',
      maxTokens: 10,
      toolDefs: [],
    };
    expect(() => parseMeta(req)).toThrow();
  });
});

describe('createStubProvider', () => {
  it('prefers the agentId@tick key over the bare agentId key', () => {
    const script: StubScript = {
      responses: {
        zeus: { toolCalls: [{ name: 'speak', args: { text: 'generic' } }] },
        'zeus@3': { toolCalls: [{ name: 'move', args: { to: 'olympus' } }] },
      },
      fallback: 'idle',
    };
    const provider = createStubProvider(script, createRng('seed-1'));
    expect(provider.kind).toBe('stub');
    return provider.complete(makeRequest({ agent: 'zeus', tick: 3 })).then((resp) => {
      expect(resp.toolCalls).toEqual([{ name: 'move', args: { to: 'olympus' } }]);
    });
  });

  it('falls back to bare agentId key when no tick-specific key matches', async () => {
    const script: StubScript = {
      responses: {
        zeus: { toolCalls: [{ name: 'speak', args: { text: 'generic' } }] },
      },
      fallback: 'idle',
    };
    const provider = createStubProvider(script, createRng('seed-1'));
    const resp = await provider.complete(makeRequest({ agent: 'zeus', tick: 99 }));
    expect(resp.toolCalls).toEqual([{ name: 'speak', args: { text: 'generic' } }]);
  });

  it('fallback "idle" returns no tool calls when nothing matches', async () => {
    const script: StubScript = { responses: {}, fallback: 'idle' };
    const provider = createStubProvider(script, createRng('seed-1'));
    const resp = await provider.complete(makeRequest({ agent: 'hera', tick: 0 }));
    expect(resp.toolCalls).toEqual([]);
  });

  it('fallback "random" picks a legal tool from req.toolDefs deterministically under the same seed', async () => {
    const script: StubScript = { responses: {}, fallback: 'random' };

    const provider1 = createStubProvider(script, createRng('same-seed'));
    const resp1 = await provider1.complete(makeRequest({ agent: 'hera', tick: 0 }));

    const provider2 = createStubProvider(script, createRng('same-seed'));
    const resp2 = await provider2.complete(makeRequest({ agent: 'hera', tick: 0 }));

    expect(resp1.toolCalls).toEqual(resp2.toolCalls);
    expect(resp1.toolCalls).toHaveLength(1);
    const toolNames = TOOL_DEFS.map((t) => t.name);
    expect(toolNames).toContain(resp1.toolCalls[0]?.name);
    expect(resp1.toolCalls[0]?.args).toEqual({});
  });

  it('fallback "random" can differ across different seeds (not hardcoded to first tool)', async () => {
    const manyTools = Array.from({ length: 20 }, (_, i) => ({
      name: `tool${i}`,
      description: 'x',
      inputSchema: {},
    }));
    const script: StubScript = { responses: {}, fallback: 'random' };

    const seen = new Set<string>();
    for (let s = 0; s < 20; s++) {
      const provider = createStubProvider(script, createRng(`seed-${s}`));
      const resp = await provider.complete(
        makeRequest({ agent: 'hera', tick: 0, toolDefs: manyTools }),
      );
      const name = resp.toolCalls[0]?.name;
      if (name) seen.add(name);
    }
    expect(seen.size).toBeGreaterThan(1);
  });

  it('usage tokens are deterministic and derived from lengths', async () => {
    const script: StubScript = {
      responses: {
        zeus: { toolCalls: [{ name: 'speak', args: { text: 'hi' } }], text: 'hello there' },
      },
      fallback: 'idle',
    };
    const provider1 = createStubProvider(script, createRng('seed-x'));
    const resp1 = await provider1.complete(makeRequest({ agent: 'zeus', tick: 0 }));

    const provider2 = createStubProvider(script, createRng('seed-x'));
    const resp2 = await provider2.complete(makeRequest({ agent: 'zeus', tick: 0 }));

    expect(resp1.usage).toEqual(resp2.usage);
    expect(Number.isInteger(resp1.usage.inputTokens)).toBe(true);
    expect(Number.isInteger(resp1.usage.outputTokens)).toBe(true);
    expect(resp1.usage.inputTokens).toBeGreaterThan(0);
  });

  it('does not mutate the rng shared across calls in a way that breaks determinism per-request', async () => {
    // Two independent providers with the same seed given the SAME single request produce
    // identical output regardless of call count on either instance beforehand.
    const script: StubScript = { responses: {}, fallback: 'random' };
    const rngA = createRng('shared-seed');
    const providerA = createStubProvider(script, rngA);
    await providerA.complete(makeRequest({ agent: 'a', tick: 0 }));
    const respAfterOneCall = await providerA.complete(makeRequest({ agent: 'b', tick: 1 }));

    const rngB = createRng('shared-seed');
    const providerB = createStubProvider(script, rngB);
    await providerB.complete(makeRequest({ agent: 'a', tick: 0 }));
    const respAfterOneCallB = await providerB.complete(makeRequest({ agent: 'b', tick: 1 }));

    expect(respAfterOneCall.toolCalls).toEqual(respAfterOneCallB.toolCalls);
  });
});

describe('registry: createProvider', () => {
  it('creates a stub provider from ProviderConfig', async () => {
    const provider = createProvider(
      { kind: 'stub', stubScript: { responses: {}, fallback: 'idle' } },
      createRng('seed'),
    );
    expect(provider.kind).toBe('stub');
    const resp = await provider.complete(makeRequest({ agent: 'zeus', tick: 0 }));
    expect(resp.toolCalls).toEqual([]);
  });

  // Task 9: 'subscription'/'apikey' build real providers now (see test/providers.test.ts for
  // the fuller coverage — kind-only, since neither provider's complete() may hit the network
  // in a unit test).
  it("builds a 'subscription' provider (kind only — no network in a unit test)", () => {
    const provider = createProvider({ kind: 'subscription' }, createRng('seed'));
    expect(provider.kind).toBe('subscription');
  });

  it("'apikey' requires an explicit apiKey — never falls back to an env var", () => {
    expect(() => createProvider({ kind: 'apikey' }, createRng('seed'))).toThrow(/apiKey/);
  });
});

describe('assertNoApiKey', () => {
  it('throws a descriptive error when ANTHROPIC_API_KEY is set and non-empty', () => {
    const env = { ...process.env, ANTHROPIC_API_KEY: 'sk-test-123' };
    expect(() => assertNoApiKey(env)).toThrow(/ANTHROPIC_API_KEY/);
  });

  it('does not throw when ANTHROPIC_API_KEY is absent', () => {
    const env: NodeJS.ProcessEnv = { ...process.env, ANTHROPIC_API_KEY: undefined };
    expect(() => assertNoApiKey(env)).not.toThrow();
  });

  it('does not throw when ANTHROPIC_API_KEY is set but empty', () => {
    const env = { ...process.env, ANTHROPIC_API_KEY: '' };
    expect(() => assertNoApiKey(env)).not.toThrow();
  });

  it('never mutates process.env', () => {
    const before = process.env.ANTHROPIC_API_KEY;
    const env = { ...process.env, ANTHROPIC_API_KEY: 'sk-should-not-leak' };
    try {
      assertNoApiKey(env);
    } catch {
      // expected
    }
    expect(process.env.ANTHROPIC_API_KEY).toBe(before);
  });
});
