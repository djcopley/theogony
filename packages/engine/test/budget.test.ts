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
import { parseMeta } from '../src/providers/stub.js';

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

function makeScenario(tokenCeiling: number | null, maxConcurrentAgents = 1): Scenario {
  return ScenarioSchema.parse({
    id: 'budget-test',
    name: 'Budget Test',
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
    maxConcurrentAgents,
    tokenCeiling,
    agentsPerTick: 3,
    reflectEveryNTicks: 5,
  });
}

function makePromptDir(): string {
  return mkdtempSync(join(tmpdir(), 'theogony-prompts-'));
}

/** Every call costs a fixed 60 input + 60 output = 120 tokens, and always declares 'noop', so
 * declaring succeeds right up until the budget gate kicks in. */
function fixedCostProvider(): ModelProvider {
  return {
    kind: 'stub',
    async complete(req): Promise<ModelResponse> {
      parseMeta(req); // sanity: a well-formed request
      return {
        text: '',
        toolCalls: [{ name: 'noop', args: {} }],
        usage: { inputTokens: 60, outputTokens: 60 },
      };
    },
  };
}

describe('token budget (Task 9, Spec §A2.4)', () => {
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

  it('pauses mid-tick once totalTokens reaches the ceiling, and resumes after it is raised', async () => {
    const scenario = makeScenario(100); // one 120-token call already exceeds this
    const provider = fixedCostProvider();
    const engine = createEngine({
      repo,
      provider,
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    await engine.step();

    let status = engine.status();
    expect(status.runStatus).toBe('paused');
    expect(status.stalledCause).toBe('cost-ceiling');
    // Halted mid-tick: still in the thinking phase, tick not yet complete.
    expect(status.phase).toBe('thinking');
    expect(status.tick).toBe(0);

    // Exactly one agent got to declare before the gate closed (maxConcurrentAgents: 1 makes
    // this deterministic: agents run strictly in selection order).
    const declared = repo
      .readTick(scenario.id, engine.currentBranch(), 0)
      .filter((e) => e.type === 'action.declared');
    expect(declared).toHaveLength(1);

    // Raise the ceiling and resume.
    repo.setTokenCeiling(scenario.id, 10_000);
    await engine.step();

    status = engine.status();
    expect(status.runStatus).toBe('active');
    expect(status.stalledCause).toBeUndefined();
    expect(status.phase).toBe('narrated');
    expect(status.tick).toBe(0);

    const finalDeclared = repo
      .readTick(scenario.id, engine.currentBranch(), 0)
      .filter((e) => e.type === 'action.declared');
    expect(finalDeclared).toHaveLength(3);
  });

  it('a null tokenCeiling never pauses the run', async () => {
    const scenario = makeScenario(null);
    const provider = fixedCostProvider();
    const engine = createEngine({
      repo,
      provider,
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    await engine.step();

    const status = engine.status();
    expect(status.runStatus).toBe('active');
    expect(status.phase).toBe('narrated');
  });

  it('calling step() again without raising the ceiling stays paused and makes no further calls', async () => {
    const scenario = makeScenario(100);
    let calls = 0;
    const provider: ModelProvider = {
      kind: 'stub',
      async complete(): Promise<ModelResponse> {
        calls++;
        return {
          text: '',
          toolCalls: [{ name: 'noop', args: {} }],
          usage: { inputTokens: 60, outputTokens: 60 },
        };
      },
    };
    const engine = createEngine({
      repo,
      provider,
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    await engine.step();
    expect(calls).toBe(1);
    expect(engine.status().runStatus).toBe('paused');

    await engine.step();
    expect(calls).toBe(1); // no new call started
    expect(engine.status().runStatus).toBe('paused');
    expect(engine.status().stalledCause).toBe('cost-ceiling');
  });

  it('Important 6: runContinuous returns promptly once the run pauses on the cost ceiling, ' +
    'instead of busy-looping no-op step() calls forever', async () => {
    const scenario = makeScenario(100); // one 120-token call already exceeds this
    let calls = 0;
    const provider: ModelProvider = {
      kind: 'stub',
      async complete(): Promise<ModelResponse> {
        calls++;
        return {
          text: '',
          toolCalls: [{ name: 'noop', args: {} }],
          usage: { inputTokens: 60, outputTokens: 60 },
        };
      },
    };
    const engine = createEngine({
      repo,
      provider,
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    // Before the fix, runContinuous only exited on its own local `paused` flag (never set by a
    // budget pause) or `until`, so it would spin `step()` — a no-op once paused — forever, never
    // resolving. `until: () => false` proves the fix isn't accidentally relying on `until` to
    // exit: the run's own row status is what stops the loop.
    const start = Date.now();
    await Promise.race([
      engine.runContinuous(1, () => false),
      new Promise((_resolve, reject) =>
        setTimeout(() => reject(new Error('runContinuous did not return within 2s')), 2000),
      ),
    ]);
    const elapsed = Date.now() - start;

    expect(engine.status().runStatus).toBe('paused');
    expect(engine.status().stalledCause).toBe('cost-ceiling');
    // Exactly one step actually ran (the one that tripped the ceiling) — the loop did not spin.
    expect(calls).toBe(1);
    expect(elapsed).toBeLessThan(1000);
  });
});
