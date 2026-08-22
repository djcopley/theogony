import type { ModelProvider, RNG } from '@theogony/core';
import { type StubScript, createStubProvider } from './stub.js';

export type ProviderKind = 'subscription' | 'apikey' | 'stub';

export interface ProviderConfig {
  kind: ProviderKind;
  stubScript?: StubScript;
}

/**
 * Builds a ModelProvider for the given config.
 * 'subscription' and 'apikey' are not implemented until Task 9 (real Anthropic providers).
 */
export function createProvider(cfg: ProviderConfig, rng: RNG): ModelProvider {
  switch (cfg.kind) {
    case 'stub': {
      const script: StubScript = cfg.stubScript ?? { responses: {}, fallback: 'idle' };
      return createStubProvider(script, rng);
    }
    case 'subscription':
      throw new Error('not implemented: subscription provider (Task 9)');
    case 'apikey':
      throw new Error('not implemented: apikey provider (Task 9)');
  }
}

/**
 * Spec §A2.1: the subscription-mode CLI (Claude Code / Claude Agent SDK auth) must never run
 * with ANTHROPIC_API_KEY set, since the SDK silently prefers the API key and shadows the
 * subscription auth, changing billing/auth behavior in a way that is invisible to the caller.
 * Throws when the var is present AND non-empty; passes when absent or empty.
 */
export function assertNoApiKey(env: NodeJS.ProcessEnv): void {
  if (env.ANTHROPIC_API_KEY) {
    throw new Error(
      'ANTHROPIC_API_KEY is set in the environment, which shadows subscription auth ' +
        '(Spec §A2.1): the SDK silently prefers the API key over Claude Code/subscription ' +
        'auth, so running with this var set would silently switch billing/auth behavior. ' +
        'Unset ANTHROPIC_API_KEY before running in subscription mode.',
    );
  }
}
