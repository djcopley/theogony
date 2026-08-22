import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ModelProvider, ModelResponse, Scenario, Tool } from '@theogony/core';
import { ScenarioSchema, TICK_PHASES, createRng } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Engine } from '../src/engine.js';
import { createEngine } from '../src/engine.js';
import { createLogger } from '../src/log.js';
import { openRepository } from '../src/persistence/index.js';
import type { Repository } from '../src/persistence/index.js';
import { createStubProvider, parseMeta } from '../src/providers/stub.js';

// A trivial tool used only by these tests (Task 6 owns tools/).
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

function makeScenario(agentsPerTick: number, maxConcurrentAgents = 8): Scenario {
  return ScenarioSchema.parse({
    id: 'triad-test',
    name: 'Triad Test',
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
    tokenCeiling: null,
    agentsPerTick,
  });
}

function makePromptDir(): string {
  return mkdtempSync(join(tmpdir(), 'theogony-prompts-'));
}

/** Flushes microtasks and one macrotask turn, enough for async provider calls to register. */
async function flush(): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

interface ControllableProvider {
  provider: ModelProvider;
  resolve(agentId: string, resp: { toolCalls: ModelResponse['toolCalls']; text?: string }): void;
  reject(agentId: string, err: Error): void;
}

function createControllableProvider(): ControllableProvider {
  const pending = new Map<
    string,
    { resolve: (r: ModelResponse) => void; reject: (e: Error) => void }
  >();
  const provider: ModelProvider = {
    kind: 'stub',
    complete(req) {
      const meta = parseMeta(req);
      return new Promise<ModelResponse>((resolve, reject) => {
        pending.set(meta.agentId, { resolve, reject });
      });
    },
  };
  return {
    provider,
    resolve(agentId, resp) {
      const entry = pending.get(agentId);
      if (!entry) throw new Error(`no pending call for ${agentId}`);
      pending.delete(agentId);
      entry.resolve({
        text: resp.text ?? '',
        toolCalls: resp.toolCalls,
        usage: { inputTokens: 1, outputTokens: 1 },
      });
    },
    reject(agentId, err) {
      const entry = pending.get(agentId);
      if (!entry) throw new Error(`no pending call for ${agentId}`);
      pending.delete(agentId);
      entry.reject(err);
    },
  };
}

describe('tick machine', () => {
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

  it('produces the full phase sequence in the event log for a completed tick', async () => {
    const scenario = makeScenario(3);
    const provider = createStubProvider({ responses: {}, fallback: 'idle' }, createRng('s'));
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

    const events = repo.readTick(scenario.id, engine.currentBranch(), 0);
    const phases = events
      .filter((e) => e.type === 'tick.phase')
      .map((e) => (e.payload as { phase: string }).phase);
    expect(phases).toEqual([...TICK_PHASES]);

    const finalStatus = engine.status();
    expect(finalStatus.phase).toBe('narrated');
    expect(finalStatus.tick).toBe(0);
  });

  it('appends action.declared events for declaring agents with stable arrival ordering', async () => {
    // maxConcurrentAgents: 1 forces a serial pool, so arrival order == selection order.
    const scenario = makeScenario(3, 1);
    const provider = createStubProvider(
      {
        responses: {
          hera: { toolCalls: [{ name: 'noop', args: {} }] },
          poseidon: { toolCalls: [{ name: 'noop', args: {} }] },
          zeus: { toolCalls: [] },
        },
        fallback: 'idle',
      },
      createRng('s'),
    );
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

    const declared = repo
      .readTick(scenario.id, engine.currentBranch(), 0)
      .filter((e) => e.type === 'action.declared');
    expect(declared.map((e) => e.actor)).toEqual(['hera', 'poseidon']);
    // seqs are unique and increasing in arrival order
    const seqs = declared.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    expect(new Set(seqs).size).toBe(2);
  });

  it('rotates attention across ticks by (ticksSinceLastActed desc, agentId asc)', async () => {
    const scenario = makeScenario(2);
    const provider = createStubProvider({ responses: {}, fallback: 'idle' }, createRng('s'));
    const engine = createEngine({
      repo,
      provider,
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    const selections: string[][] = [];
    for (let t = 0; t < 4; t++) {
      await engine.step();
      const ev = repo
        .readTick(scenario.id, engine.currentBranch(), t)
        .find((e) => e.type === 'agent.selected');
      const agents = ev ? (ev.payload as { agents: string[] }).agents : [];
      selections.push([...agents].sort());
    }

    expect(selections[0]).toEqual(['hera', 'poseidon', 'zeus']);
    expect(selections[1]).toEqual(['hera', 'poseidon']);
    expect(selections[2]).toEqual(['hera', 'zeus']);
    expect(selections[3]).toEqual(['hera', 'poseidon']);
  });

  it('resolving phase (no-op resolver) emits failed action.resolved with reason no-resolver', async () => {
    const scenario = makeScenario(3, 1);
    const provider = createStubProvider(
      { responses: { hera: { toolCalls: [{ name: 'noop', args: {} }] } }, fallback: 'idle' },
      createRng('s'),
    );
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

    const resolved = repo
      .readTick(scenario.id, engine.currentBranch(), 0)
      .filter((e) => e.type === 'action.resolved');
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.payload).toMatchObject({ outcome: 'failed', reason: 'no-resolver' });
  });

  it('status() during thinking reports per-agent thinking/declared, driven manually', async () => {
    const scenario = makeScenario(3, 8);
    const control = createControllableProvider();
    const engine = createEngine({
      repo,
      provider: control.provider,
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    const stepPromise = engine.step();
    await flush();

    let status = engine.status();
    expect(status.phase).toBe('thinking');
    expect(status.agents.map((a) => a.agent).sort()).toEqual(['hera', 'poseidon', 'zeus']);
    expect(status.agents.every((a) => a.state === 'thinking')).toBe(true);

    control.resolve('zeus', { toolCalls: [{ name: 'noop', args: {} }] });
    await flush();
    status = engine.status();
    expect(status.agents.find((a) => a.agent === 'zeus')?.state).toBe('declared');
    expect(status.agents.find((a) => a.agent === 'hera')?.state).toBe('thinking');

    control.resolve('hera', { toolCalls: [] });
    control.resolve('poseidon', { toolCalls: [{ name: 'noop', args: {} }] });
    await stepPromise;

    const finalStatus = engine.status();
    expect(finalStatus.phase).toBe('narrated');
    expect(finalStatus.agents.find((a) => a.agent === 'hera')?.state).toBe('idle');
    expect(finalStatus.agents.find((a) => a.agent === 'poseidon')?.state).toBe('declared');
  });
});

describe('kill-and-resume', () => {
  let dbDir: string;
  let dbPath: string;
  let promptDir: string;

  beforeEach(() => {
    dbDir = mkdtempSync(join(tmpdir(), 'theogony-db-'));
    dbPath = join(dbDir, 'run.db');
    promptDir = makePromptDir();
  });

  afterEach(() => {
    rmSync(dbDir, { recursive: true, force: true });
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('resumes mid-tick from persisted phase without duplicating already-declared actions', async () => {
    const scenario = makeScenario(3, 8);
    const control = createControllableProvider();

    const repo1 = openRepository(dbPath);
    const engine: Engine = createEngine({
      repo: repo1,
      provider: control.provider,
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    const stepPromise = engine.step();
    await flush();

    control.resolve('hera', { toolCalls: [{ name: 'noop', args: {} }] });
    control.resolve('zeus', { toolCalls: [{ name: 'noop', args: {} }] });
    await flush();
    control.reject('poseidon', new Error('simulated crash'));

    await expect(stepPromise).rejects.toThrow('simulated crash');

    const branch = engine.currentBranch();
    const declaredBeforeCrash = repo1
      .readTick(scenario.id, branch, 0)
      .filter((e) => e.type === 'action.declared');
    expect(declaredBeforeCrash).toHaveLength(2);
    expect(repo1.getPhase(scenario.id, branch)).toEqual({ tick: 0, phase: 'thinking' });
    repo1.close();

    // "Recreate the engine on the same db" — a fresh repo + engine instance, resuming.
    const repo2 = openRepository(dbPath);
    const normalProvider = createStubProvider({ responses: {}, fallback: 'idle' }, createRng('s2'));
    const engine2 = createEngine({
      repo: repo2,
      provider: normalProvider,
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    await engine2.step();

    const finalDeclared = repo2
      .readTick(scenario.id, engine2.currentBranch(), 0)
      .filter((e) => e.type === 'action.declared');
    // Still exactly hera + zeus: poseidon idled under the fallback:'idle' stub on resume, and
    // hera/zeus were never re-run.
    expect(finalDeclared.map((e) => e.actor).sort()).toEqual(['hera', 'zeus']);

    const finalStatus = engine2.status();
    expect(finalStatus.phase).toBe('narrated');
    expect(finalStatus.tick).toBe(0);

    repo2.close();
  });
});

describe('fork/useBranch', () => {
  it('fork delegates to repo.createFork and useBranch switches the active branch', async () => {
    const repo = openRepository(':memory:');
    const promptDir = makePromptDir();
    const scenario = makeScenario(3, 8);
    const provider = createStubProvider({ responses: {}, fallback: 'idle' }, createRng('s'));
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
    const forkId = engine.fork(1, `fork-${randomUUID()}`);
    expect(forkId).not.toBe(engine.currentBranch());

    engine.useBranch(forkId);
    expect(engine.currentBranch()).toBe(forkId);

    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });
});
