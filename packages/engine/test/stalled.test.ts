import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelProvider, ModelResponse, Scenario, Tool } from '@theogony/core';
import { ScenarioSchema, createRng } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createEngine } from '../src/engine.js';
import { createLogger } from '../src/log.js';
import { openRepository } from '../src/persistence/index.js';
import type { Repository } from '../src/persistence/index.js';

const noopTool: Tool = {
  id: 'noop',
  description: 'Do nothing.',
  argsSchema: z.object({}).strict(),
  icon: 'o',
  cost: () => 0,
  precondition: () => ({ ok: true }),
  resolve: () => [],
  visibility: () => ({ kind: 'hidden' }),
};

const TOOLS = new Map<string, Tool>([['noop', noopTool]]);
const AGENT_NAMES = ['Zeus', 'Hera', 'Poseidon'];

function makeScenario(): Scenario {
  return ScenarioSchema.parse({
    id: 'stalled-test',
    name: 'Stalled Test',
    seed: 'seed-1',
    agents: AGENT_NAMES.map((name) => ({
      name,
      domain: 'test',
      faction: 'olympians',
      prompt: `You are ${name}.`,
      tools: ['noop'],
      modelTier: 'stub',
      icon: '*',
      startingPower: 100,
      startingTrust: {},
      startingLocation: 'olympus',
    })),
    locations: {
      olympus: { name: 'Olympus', connections: {}, capacity: null, properties: {}, population: 0 },
    },
    trust: {},
    propheciesInFlight: [],
    maxConcurrentAgents: 8,
    tokenCeiling: null,
    agentsPerTick: 3,
    reflectEveryNTicks: 5,
  });
}

function makePromptDir(): string {
  return mkdtempSync(join(tmpdir(), 'theogony-prompts-'));
}

function alwaysThrows(err: unknown): ModelProvider {
  return {
    kind: 'stub',
    async complete(): Promise<ModelResponse> {
      throw err;
    },
  };
}

function alwaysDeclares(): ModelProvider {
  return {
    kind: 'stub',
    async complete(): Promise<ModelResponse> {
      return {
        text: '',
        toolCalls: [{ name: 'noop', args: {} }],
        usage: { inputTokens: 1, outputTokens: 1 },
      };
    },
  };
}

describe('stalled runs (Task 9, Spec §A2.3)', () => {
  let repo: Repository;
  let promptDir: string;

  beforeEach(() => {
    repo = openRepository(':memory:');
    promptDir = makePromptDir();
  });

  afterEach(() => {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('an auth error stalls the run with cause "auth", never retrying', async () => {
    const scenario = makeScenario();
    const provider = alwaysThrows({ status: 401, message: 'authentication_error' });
    const engine = createEngine({
      repo,
      provider,
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
      // Real sleep would make an exhausted-retry test slow; auth never retries, so this only
      // guards against a classification regression silently reintroducing backoff delays.
      retrySleep: async () => {
        throw new Error('should never sleep: auth errors are not retried');
      },
    });

    await expect(engine.step()).rejects.toThrow();

    const status = engine.status();
    expect(status.runStatus).toBe('stalled');
    expect(status.stalledCause).toBe('auth');
    // Resumable: the persisted phase stays mid-tick, not lost.
    expect(status.phase).toBe('thinking');
    expect(status.tick).toBe(0);
  });

  it('a quota error stalls the run with cause "quota", distinct from "auth"', async () => {
    const scenario = makeScenario();
    const provider = alwaysThrows(new Error('insufficient_quota: credit balance is too low'));
    const engine = createEngine({
      repo,
      provider,
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    await expect(engine.step()).rejects.toThrow();

    expect(engine.status().runStatus).toBe('stalled');
    expect(engine.status().stalledCause).toBe('quota');
  });

  it('an unrecognized failure stalls the run with cause "model-error"', async () => {
    const scenario = makeScenario();
    const provider = alwaysThrows(new Error('unexpected shape'));
    const engine = createEngine({
      repo,
      provider,
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    await expect(engine.step()).rejects.toThrow();

    expect(engine.status().runStatus).toBe('stalled');
    expect(engine.status().stalledCause).toBe('model-error');
  });

  it('re-stepping after swapping in a working provider resumes and completes the tick', async () => {
    const scenario = makeScenario();
    const repoPath = repo; // same in-memory repo carried across engine instances below

    const failingEngine = createEngine({
      repo: repoPath,
      provider: alwaysThrows({ status: 401 }),
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    await expect(failingEngine.step()).rejects.toThrow();
    expect(failingEngine.status().runStatus).toBe('stalled');
    expect(failingEngine.status().stalledCause).toBe('auth');

    // A fresh engine over the same repo/branch state, with a working provider — mirrors an
    // operator fixing credentials and resuming.
    const resumedEngine = createEngine({
      repo: repoPath,
      provider: alwaysDeclares(),
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    await resumedEngine.step();

    const status = resumedEngine.status();
    expect(status.runStatus).toBe('active');
    expect(status.stalledCause).toBeUndefined();
    expect(status.phase).toBe('narrated');
    expect(status.tick).toBe(0);

    const declared = repo
      .readTick(scenario.id, resumedEngine.currentBranch(), 0)
      .filter((e) => e.type === 'action.declared');
    expect(declared).toHaveLength(3);
  });
});
