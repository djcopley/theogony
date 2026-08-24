import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelProvider, ModelResponse, Scenario, Tool } from '@theogony/core';
import { ScenarioSchema, createRng } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { InterventionInFlightError, createEngine } from '../src/engine.js';
import type { Engine } from '../src/engine.js';
import { adjustEvents } from '../src/interventions.js';
import { createLogger } from '../src/log.js';
import { openRepository } from '../src/persistence/index.js';
import type { Repository } from '../src/persistence/index.js';
import { parseMeta } from '../src/providers/stub.js';

/**
 * Important 5: `TickMachine.step` captures its `seqCounter` once from the tick's row count and
 * allocates every phase's event seqs off that in-memory value; `Engine.intervene` used to compute
 * its own seq from a FRESH `repo.readTick(...).length` at call time. A concurrent `intervene()`
 * arriving mid-`step()` could therefore compute a seq a phase already in flight was about to use
 * too, colliding on the `(run_id, branch_id, tick, seq)` primary key. The fix: `intervene()` now
 * refuses (throws `InterventionInFlightError`) while a step is in flight, rather than risking the
 * race.
 */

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

function makeScenario(): Scenario {
  return ScenarioSchema.parse({
    id: 'race-test',
    name: 'Race Test',
    seed: 'seed-1',
    agents: [
      {
        name: 'Zeus',
        domain: 'test',
        faction: 'olympians',
        prompt: 'You are Zeus.',
        tools: ['noop'],
        modelTier: 'stub',
        icon: '*',
        startingPower: 100,
        startingTrust: {},
        startingLocation: 'olympus',
      },
    ],
    locations: {
      olympus: { name: 'Olympus', connections: {}, capacity: null, properties: {}, population: 0 },
    },
    trust: {},
    propheciesInFlight: [],
    maxConcurrentAgents: 1,
    tokenCeiling: null,
    agentsPerTick: 1,
    reflectEveryNTicks: 5,
  });
}

/** A provider whose `complete()` call for a given agent only resolves once the test explicitly
 * releases it — lets a test hold a `step()` call "mid-tick" (in the 'thinking' phase) so it can
 * observe `intervene()`'s behaviour while a step is genuinely in flight. */
function createControllableProvider(): {
  provider: ModelProvider;
  release(agentId: string, resp: { toolCalls: ModelResponse['toolCalls'] }): void;
} {
  const pending = new Map<string, (r: ModelResponse) => void>();
  const provider: ModelProvider = {
    kind: 'stub',
    complete(req) {
      const meta = parseMeta(req);
      return new Promise<ModelResponse>((resolve) => {
        pending.set(meta.agentId, resolve);
      });
    },
  };
  return {
    provider,
    release(agentId, resp) {
      const resolve = pending.get(agentId);
      if (!resolve) throw new Error(`no pending call for ${agentId}`);
      pending.delete(agentId);
      resolve({ text: '', toolCalls: resp.toolCalls, usage: { inputTokens: 1, outputTokens: 1 } });
    },
  };
}

async function flush(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

describe('intervention/step seq race (Important 5)', () => {
  let repo: Repository;
  let promptDir: string;
  let engine: Engine;

  beforeEach(() => {
    repo = openRepository(':memory:');
    promptDir = mkdtempSync(join(tmpdir(), 'theogony-race-'));
  });

  afterEach(() => {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('intervene() during an in-flight step() throws InterventionInFlightError instead of ' +
    'racing to a PK collision; the step still completes and the intervention can be retried ' +
    'once it settles', async () => {
    const scenario = makeScenario();
    const { provider, release } = createControllableProvider();
    engine = createEngine({
      repo,
      provider,
      rng: createRng(scenario.seed),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    const stepPromise = engine.step();
    await flush(); // let the 'thinking' phase start and block on zeus's provider.complete()

    expect(() => engine.intervene(adjustEvents({ agent: 'zeus', powerDelta: -1 }))).toThrow(
      InterventionInFlightError,
    );

    // Release the held call so the step can finish.
    release('zeus', { toolCalls: [] });
    await stepPromise;

    expect(engine.status().phase).toBe('narrated');
    // No PK-violation exception escaped `step()` — reaching here at all proves it — and every
    // seq within the tick is still unique.
    const tickEvents = repo.readTick(scenario.id, engine.currentBranch(), 0);
    const seqs = tickEvents.map((e) => e.seq);
    expect(new Set(seqs).size).toBe(seqs.length);

    // Once settled, the SAME intervention now succeeds.
    const appended = engine.intervene(adjustEvents({ agent: 'zeus', powerDelta: -1 }));
    expect(appended).toHaveLength(2);
    expect(appended.every((e) => e.branchId === engine.currentBranch())).toBe(true);
  });
});

describe('concurrent step() calls', () => {
  let repo: Repository;
  let promptDir: string;

  beforeEach(() => {
    repo = openRepository(':memory:');
    promptDir = mkdtempSync(join(tmpdir(), 'theogony-race-'));
  });

  afterEach(() => {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('a step() issued while another is mid-tick joins it instead of starting a second tick', async () => {
    const scenario = makeScenario();
    const { provider, release } = createControllableProvider();
    const engine = createEngine({
      repo,
      provider,
      rng: createRng(scenario.seed),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    const first = engine.step();
    await flush();
    expect(engine.status().stepping).toBe(true);

    const second = engine.step();
    await flush();
    expect(engine.status().tick).toBe(0);
    expect(engine.status().phase).toBe('thinking');

    release('zeus', { toolCalls: [] });
    await Promise.all([first, second]);

    expect(engine.status().stepping).toBe(false);
    expect(engine.status().tick).toBe(0);
    expect(engine.status().phase).toBe('narrated');
    expect(
      repo
        .readTick(engine.runId, engine.currentBranch(), 0)
        .filter((e) => e.type === 'agent.selected'),
    ).toHaveLength(1);
  });

  it('status().playing reflects runContinuous being active', async () => {
    const scenario = makeScenario();
    const { provider, release } = createControllableProvider();
    const engine = createEngine({
      repo,
      provider,
      rng: createRng(scenario.seed),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    expect(engine.status().playing).toBe(false);
    const run = engine.runContinuous(1);
    await flush();
    expect(engine.status().playing).toBe(true);
    engine.pause();
    release('zeus', { toolCalls: [] });
    await run;
    expect(engine.status().playing).toBe(false);
  });
});
