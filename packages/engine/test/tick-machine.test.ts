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

function makeScenario(
  agentsPerTick: number,
  maxConcurrentAgents = 8,
  reflectEveryNTicks = 5,
): Scenario {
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
    reflectEveryNTicks,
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

  it('resolving phase resolves declared actions via the real deterministic resolver by default', async () => {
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
    // noopTool has zero cost, an always-true precondition, and emits no events, so it succeeds.
    expect(resolved[0]?.payload).toMatchObject({ outcome: 'ok' });
  });

  it('an injected resolver overrides the default (used by tests that want to isolate phase sequencing)', async () => {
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
      resolver: (_state, declared) =>
        declared.map((d) => ({
          type: 'action.resolved' as const,
          actor: d.agent,
          target: null,
          location: null,
          visibility: { kind: 'hidden' as const },
          payload: {
            tool: d.tool,
            declaredSeq: d.declaredSeq,
            outcome: 'failed',
            reason: 'stubbed',
          },
          intervention: false,
        })),
    });

    await engine.step();

    const resolved = repo
      .readTick(scenario.id, engine.currentBranch(), 0)
      .filter((e) => e.type === 'action.resolved');
    expect(resolved).toHaveLength(1);
    expect(resolved[0]?.payload).toMatchObject({ outcome: 'failed', reason: 'stubbed' });
  });

  it('status() during thinking reports per-agent thinking/declared/error, driven manually', async () => {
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

    // Reject poseidon while hera is still pending: step() must not settle yet (the drain waits
    // for hera too), so status() observably reports poseidon 'error' alongside hera 'thinking'.
    control.reject('poseidon', new Error('boom'));
    await flush();
    status = engine.status();
    expect(status.agents.find((a) => a.agent === 'poseidon')).toEqual({
      agent: 'poseidon',
      state: 'error',
      error: 'boom',
    });
    expect(status.agents.find((a) => a.agent === 'hera')?.state).toBe('thinking');

    control.resolve('hera', { toolCalls: [] });
    await expect(stepPromise).rejects.toThrow('boom');

    const finalStatus = engine.status();
    expect(finalStatus.agents.find((a) => a.agent === 'hera')?.state).toBe('idle');
    expect(finalStatus.agents.find((a) => a.agent === 'poseidon')?.state).toBe('error');
  });

  it('drains in-flight thinking promises before step() rejects, so no late write ever touches a closed repo', async () => {
    const scenario = makeScenario(3, 8);
    const control = createControllableProvider();

    let closed = false;
    const writeOrder: string[] = [];
    const guardedRepo = new Proxy(repo, {
      get(target, prop, receiver) {
        const orig = Reflect.get(target, prop, receiver);
        if (typeof orig !== 'function') {
          return orig;
        }
        if (prop === 'appendEvents') {
          return (events: Parameters<Repository['appendEvents']>[0]) => {
            if (closed) throw new Error('write to repo after close: appendEvents');
            for (const e of events) {
              writeOrder.push(`appendEvents:${e.type}:${e.actor ?? ''}`);
            }
            return (target.appendEvents as (e: typeof events) => void)(events);
          };
        }
        if (prop === 'recordModelCall') {
          return (row: Parameters<Repository['recordModelCall']>[0]) => {
            if (closed) throw new Error('write to repo after close: recordModelCall');
            writeOrder.push(`recordModelCall:${row.agent}`);
            return (target.recordModelCall as (r: typeof row) => void)(row);
          };
        }
        return (orig as (...args: unknown[]) => unknown).bind(target);
      },
    }) as Repository;

    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);

    const engine = createEngine({
      repo: guardedRepo,
      provider: control.provider,
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    const stepPromise = engine.step();
    let settled = false;
    stepPromise.catch(() => {
      settled = true;
      writeOrder.push('step-rejected');
    });

    await flush();
    control.reject('hera', new Error('boom'));
    await flush();
    // hera rejected but zeus/poseidon are still in flight: the drain means step() must not have
    // settled yet (a bare Promise.all would have rejected here already).
    expect(settled).toBe(false);

    control.resolve('zeus', { toolCalls: [{ name: 'noop', args: {} }] });
    control.resolve('poseidon', { toolCalls: [] });

    await expect(stepPromise).rejects.toThrow('boom');
    await flush();

    // Simulate the dangerous caller pattern the finding described: treat the rejection as fatal
    // and close the repo immediately after observing it.
    closed = true;

    process.off('unhandledRejection', onUnhandled);
    expect(unhandled).toEqual([]);

    // zeus's declaration was written strictly before step() settled — never dropped, and never
    // attempted afterward.
    const zeusDeclareIdx = writeOrder.findIndex((w) => w === 'appendEvents:action.declared:zeus');
    const rejectedIdx = writeOrder.indexOf('step-rejected');
    expect(zeusDeclareIdx).toBeGreaterThanOrEqual(0);
    expect(zeusDeclareIdx).toBeLessThan(rejectedIdx);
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

describe('reflection resume-safety', () => {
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

  it("a crash mid-reflection (after some agents' reflect calls already completed) resumes " +
    'without duplicating any completed reflect model call or agent.reflected event', async () => {
    // reflectEveryNTicks: 1 -> the very first tick (tick 0) is a reflection tick.
    const scenario = makeScenario(3, 8, 1);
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

    // All three declare a real action, so the declare step is fully done (no agent will be
    // re-run for declaring on resume) — isolates this test to the reflection sub-step.
    control.resolve('zeus', { toolCalls: [{ name: 'noop', args: {} }] });
    control.resolve('hera', { toolCalls: [{ name: 'noop', args: {} }] });
    control.resolve('poseidon', { toolCalls: [{ name: 'noop', args: {} }] });
    await flush();
    await flush(); // let the reflection sub-step's calls register as pending

    control.resolve('zeus#reflect', { toolCalls: [], text: 'Zeus reflects on the day.' });
    // Hera's reflect call completes successfully but with nothing new to say (empty text) —
    // a legitimate 'ok' outcome that must not be retried, even though it produced no event.
    control.resolve('hera#reflect', { toolCalls: [], text: '' });
    control.reject('poseidon#reflect', new Error('simulated crash'));

    await expect(stepPromise).rejects.toThrow('simulated crash');

    const branch = engine.currentBranch();
    const reflectCallsBeforeCrash = repo1
      .listModelCalls(scenario.id, branch, 0)
      .filter((c) => c.agent.endsWith('#reflect'));
    expect(reflectCallsBeforeCrash.map((c) => `${c.agent}:${c.status}`).sort()).toEqual(
      ['hera#reflect:ok', 'poseidon#reflect:error', 'zeus#reflect:ok'].sort(),
    );
    const reflectedBeforeCrash = repo1
      .readTick(scenario.id, branch, 0)
      .filter((e) => e.type === 'agent.reflected');
    expect(reflectedBeforeCrash.map((e) => e.actor)).toEqual(['zeus']);
    repo1.close();

    // Resume: a fresh repo + engine over the same db, with a deterministic stub provider
    // scripted only for poseidon's retried reflect call.
    const repo2 = openRepository(dbPath);
    const resumeProvider = createStubProvider(
      {
        responses: {
          'poseidon#reflect@0': {
            toolCalls: [],
            text: 'Poseidon reflects after surviving the storm.',
          },
        },
        fallback: 'idle',
      },
      createRng('s2'),
    );
    const engine2 = createEngine({
      repo: repo2,
      provider: resumeProvider,
      rng: createRng('s'),
      logger: createLogger(() => {}),
      scenario,
      tools: TOOLS,
      promptDir,
    });

    await engine2.step();

    const branch2 = engine2.currentBranch();
    const finalStatus = engine2.status();
    expect(finalStatus.phase).toBe('narrated');
    expect(finalStatus.tick).toBe(0);

    const reflectCallsFinal = repo2
      .listModelCalls(scenario.id, branch2, 0)
      .filter((c) => c.agent.endsWith('#reflect'));
    // zeus/hera: exactly one call each (their 'ok' row from before the crash — NOT repeated).
    expect(reflectCallsFinal.filter((c) => c.agent === 'zeus#reflect')).toHaveLength(1);
    expect(reflectCallsFinal.filter((c) => c.agent === 'hera#reflect')).toHaveLength(1);
    // poseidon: the original failed attempt, plus exactly one retry — not repeated further.
    expect(reflectCallsFinal.filter((c) => c.agent === 'poseidon#reflect')).toHaveLength(2);
    expect(
      reflectCallsFinal.filter((c) => c.agent === 'poseidon#reflect' && c.status === 'ok'),
    ).toHaveLength(1);

    const reflectedFinal = repo2
      .readTick(scenario.id, branch2, 0)
      .filter((e) => e.type === 'agent.reflected');
    // Exactly one event per agent that ever produced a narrative — no duplicates, and no event
    // at all for hera (whose completed call had nothing new to say).
    expect(reflectedFinal.filter((e) => e.actor === 'zeus')).toHaveLength(1);
    expect(reflectedFinal.filter((e) => e.actor === 'hera')).toHaveLength(0);
    expect(reflectedFinal.filter((e) => e.actor === 'poseidon')).toHaveLength(1);
    expect(reflectedFinal).toHaveLength(2);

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
