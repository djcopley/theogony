import type { ModelProvider, ModelRequest, ModelResponse } from '@theogony/core';
import { describe, expect, it } from 'vitest';
import { createLogger } from '../src/log.js';
import { DEFAULT_RETRY_POLICY, classifyError, withRetry } from '../src/providers/retry.js';

const REQ: ModelRequest = {
  system: 's',
  messages: [{ role: 'user', content: 'hi' }],
  model: 'stub',
  maxTokens: 100,
  toolDefs: [],
};

const OK_RESPONSE: ModelResponse = {
  text: 'ok',
  toolCalls: [],
  usage: { inputTokens: 1, outputTokens: 1 },
};

function silentLogger() {
  return createLogger(() => {});
}

function flakyProvider(failures: unknown[]): { provider: ModelProvider; calls: number } {
  let calls = 0;
  const queue = [...failures];
  const provider: ModelProvider = {
    kind: 'stub',
    async complete(): Promise<ModelResponse> {
      calls++;
      const next = queue.shift();
      if (next !== undefined) {
        throw next;
      }
      return OK_RESPONSE;
    },
  };
  return {
    provider,
    get calls() {
      return calls;
    },
  } as { provider: ModelProvider; calls: number };
}

describe('classifyError', () => {
  it('classifies HTTP 401/403 and auth-flavored messages as auth', () => {
    expect(classifyError({ status: 401 })).toBe('auth');
    expect(classifyError({ status: 403 })).toBe('auth');
    expect(classifyError(new Error('authentication_error: invalid x-api-key'))).toBe('auth');
    expect(classifyError({ error: 'authentication_failed' })).toBe('auth');
    expect(classifyError({ error: 'oauth_org_not_allowed' })).toBe('auth');
  });

  it('classifies billing/credit exhaustion as quota, distinct from plain rate limiting', () => {
    expect(classifyError(new Error('insufficient_quota: credit balance too low'))).toBe('quota');
    expect(classifyError({ error: 'billing_error' })).toBe('quota');
    expect(classifyError(new Error('monthly quota exceeded'))).toBe('quota');
  });

  it('classifies a plain 429 rate limit (no quota/billing wording) as transient', () => {
    expect(classifyError({ status: 429 })).toBe('transient');
    expect(classifyError({ error: 'rate_limit' })).toBe('transient');
  });

  it('classifies timeouts, network errors, 5xx, and overloaded as transient', () => {
    expect(classifyError({ status: 500 })).toBe('transient');
    expect(classifyError({ status: 503 })).toBe('transient');
    expect(classifyError(new Error('overloaded_error'))).toBe('transient');
    expect(classifyError(new Error('ETIMEDOUT'))).toBe('transient');
    expect(classifyError(new Error('fetch failed'))).toBe('transient');
    expect(classifyError({ error: 'server_error' })).toBe('transient');
  });

  it('classifies everything else as fatal', () => {
    expect(classifyError(new Error('boom'))).toBe('fatal');
    expect(classifyError({ status: 400 })).toBe('fatal');
    expect(classifyError('a plain string')).toBe('fatal');
  });
});

describe('withRetry', () => {
  it('retries a transient failure with exponential backoff and succeeds within the attempt budget', async () => {
    const sleeps: number[] = [];
    const sleep = async (ms: number): Promise<void> => {
      sleeps.push(ms);
    };
    const flaky = flakyProvider([{ status: 503 }, { status: 503 }, { status: 503 }]);
    const wrapped = withRetry(flaky.provider, DEFAULT_RETRY_POLICY, silentLogger(), sleep);

    const resp = await wrapped.complete(REQ);

    expect(resp).toEqual(OK_RESPONSE);
    expect(flaky.calls).toBe(4);
    expect(sleeps).toEqual([500, 1000, 2000]);
  });

  it('caps backoff at policy.maxMs', async () => {
    const sleeps: number[] = [];
    const sleep = async (ms: number): Promise<void> => {
      sleeps.push(ms);
    };
    const flaky = flakyProvider([
      { status: 503 },
      { status: 503 },
      { status: 503 },
      { status: 503 },
    ]);
    const wrapped = withRetry(
      flaky.provider,
      { attempts: 5, baseMs: 500, maxMs: 1200 },
      silentLogger(),
      sleep,
    );

    await wrapped.complete(REQ);

    expect(sleeps).toEqual([500, 1000, 1200, 1200]);
  });

  it('does not retry an auth error: throws on the first attempt', async () => {
    const sleeps: number[] = [];
    const flaky = flakyProvider([{ status: 401 }]);
    const wrapped = withRetry(flaky.provider, DEFAULT_RETRY_POLICY, silentLogger(), async (ms) => {
      sleeps.push(ms);
    });

    await expect(wrapped.complete(REQ)).rejects.toMatchObject({ status: 401 });
    expect(flaky.calls).toBe(1);
    expect(sleeps).toEqual([]);
  });

  it('does not retry a quota error', async () => {
    const flaky = flakyProvider([new Error('insufficient_quota')]);
    const wrapped = withRetry(flaky.provider, DEFAULT_RETRY_POLICY, silentLogger(), async () => {});

    await expect(wrapped.complete(REQ)).rejects.toThrow('insufficient_quota');
    expect(flaky.calls).toBe(1);
  });

  it('gives up and throws the last error once attempts are exhausted', async () => {
    const flaky = flakyProvider([
      { status: 503 },
      { status: 503 },
      { status: 503 },
      { status: 503 },
    ]);
    const wrapped = withRetry(flaky.provider, DEFAULT_RETRY_POLICY, silentLogger(), async () => {});

    await expect(wrapped.complete(REQ)).rejects.toMatchObject({ status: 503 });
    expect(flaky.calls).toBe(4);
  });

  it('preserves the wrapped provider kind', () => {
    const wrapped = withRetry(
      { kind: 'apikey', complete: async () => OK_RESPONSE },
      DEFAULT_RETRY_POLICY,
      silentLogger(),
    );
    expect(wrapped.kind).toBe('apikey');
  });
});
