import type { ModelRequest } from '@theogony/core';
import { describe, expect, it } from 'vitest';
import { createSubscriptionProvider } from '../src/providers/subscription.js';

// Live smoke test for the subscription provider (Task 9). Exercises the real
// @anthropic-ai/claude-agent-sdk `query()` call against a live, already-authenticated `claude`
// CLI subprocess (subscription auth — no ANTHROPIC_API_KEY, ever). Never run in CI/`pnpm test`:
// the `live` vitest project (vitest.workspace.ts) only picks up this directory, and `pnpm test`
// only runs the `theogony` project. Skipped unless THEOGONY_LIVE=1 (`pnpm test:live`).
const liveEnabled = process.env.THEOGONY_LIVE === '1';

const REQ: ModelRequest = {
  system: 'You are a terse test assistant. Reply with a short greeting, no tool calls.',
  messages: [{ role: 'user', content: 'Say hello in exactly one short sentence.' }],
  model: 'standard',
  maxTokens: 256,
  toolDefs: [],
};

describe.runIf(liveEnabled)('subscription provider (live)', () => {
  it('completes one tiny request and returns non-empty text', async () => {
    const provider = createSubscriptionProvider({
      modelMap: { standard: 'claude-sonnet-5' },
    });

    const resp = await provider.complete(REQ);

    expect(resp.text.trim().length).toBeGreaterThan(0);
  }, 60_000);
});

describe.skipIf(liveEnabled)('subscription provider (live, skipped)', () => {
  it.skip('set THEOGONY_LIVE=1 to run the live subscription smoke test', () => {});
});
