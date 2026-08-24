import type { ModelProvider, RNG } from '@theogony/core';
import { createApiKeyProvider } from './apikey.js';
import { DEFAULT_MODEL_MAP } from './models.js';
import { type StubScript, createStubProvider } from './stub.js';
import { createSubscriptionProvider } from './subscription.js';

export type ProviderKind = 'subscription' | 'apikey' | 'stub';

export interface ProviderConfig {
  kind: ProviderKind;
  stubScript?: StubScript;
  /** 'subscription'/'apikey' only: maps a `Persona.modelTier` string to a real Claude model id.
   * Merged over `DEFAULT_MODEL_MAP`, which already covers every tier the shipped scenarios use;
   * only tiers named here override it. */
  modelMap?: Record<string, string>;
  /** 'apikey' only: passed straight through to `createApiKeyProvider` — NEVER read from
   * `process.env.ANTHROPIC_API_KEY` here or by any caller of this function (Spec §A2.1). */
  apiKey?: string;
}

function mergedModelMap(cfg: ProviderConfig): Record<string, string> {
  return { ...DEFAULT_MODEL_MAP, ...(cfg.modelMap ?? {}) };
}

/** Builds a ModelProvider for the given config (Task 9: real subscription/apikey providers). */
export function createProvider(cfg: ProviderConfig, rng: RNG): ModelProvider {
  switch (cfg.kind) {
    case 'stub': {
      const script: StubScript = cfg.stubScript ?? { responses: {}, fallback: 'idle' };
      return createStubProvider(script, rng);
    }
    case 'subscription':
      return createSubscriptionProvider({ modelMap: mergedModelMap(cfg) });
    case 'apikey':
      if (!cfg.apiKey) {
        throw new Error("createProvider: kind 'apikey' requires opts.apiKey");
      }
      return createApiKeyProvider({ apiKey: cfg.apiKey, modelMap: mergedModelMap(cfg) });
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
