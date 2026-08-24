import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AgentState, ForgedToolSpec, Scenario, WorldState } from '@theogony/core';
import { ForgedToolSpecSchema, createRng } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadTools } from '../src/content/load.js';
import { createEngine } from '../src/engine.js';
import { checkTriggers, materializeForgedTool, projectForgedTools } from '../src/forge/runtime.js';
import { createLogger } from '../src/log.js';
import { openRepository } from '../src/persistence/index.js';
import type { Repository } from '../src/persistence/index.js';
import type { StubScript } from '../src/providers/stub.js';
import { createStubProvider } from '../src/providers/stub.js';
import { goldenScenario } from './golden-fixture.js';
import { serializeEventsIgnoringBranch, ticksInRange } from './support.js';

const rng = createRng('forged-test');
const staticTools = loadTools();

function agent(overrides: Partial<AgentState> & { id: string }): AgentState {
  return {
    name: overrides.id,
    domain: 'test',
    faction: 'test',
    location: 'olympus',
    power: 100,
    alive: true,
    modelTier: 'stub',
    tools: [],
    ...overrides,
  };
}

function world(overrides: Partial<WorldState> = {}): WorldState {
  return {
    tick: 0,
    agents: {},
    locations: {},
    oaths: [],
    activeTriggers: [],
    ...overrides,
  };
}

function baseSpec(overrides: Partial<ForgedToolSpec> = {}): ForgedToolSpec {
  return {
    id: 'forged.0.test-bolt',
    name: 'Test Bolt',
    description: 'A test forged tool.',
    myth: 'Forged in a test.',
    primitives: [],
    baseCost: 5,
    glyphSeed: 'seed-1',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Schema validation (Step 1)
// ---------------------------------------------------------------------------

describe('ForgedToolSpecSchema', () => {
  it('rejects more than 8 primitives', () => {
    const primitives = Array.from({ length: 9 }, () => ({ kind: 'always' as const }));
    const spec = baseSpec({
      primitives: primitives.map(() => ({
        kind: 'conditional' as const,
        if: { kind: 'always' as const },
        then: { kind: 'powerDelta' as const, target: 'zeus', delta: -1 },
      })),
    });
    expect(ForgedToolSpecSchema.safeParse(spec).success).toBe(false);
  });

  it('accepts exactly 8 primitives', () => {
    const spec = baseSpec({
      primitives: Array.from({ length: 8 }, () => ({
        kind: 'conditional' as const,
        if: { kind: 'always' as const },
        then: { kind: 'powerDelta' as const, target: 'zeus', delta: -1 },
      })),
    });
    expect(ForgedToolSpecSchema.safeParse(spec).success).toBe(true);
  });

  it('rejects an unknown primitive kind', () => {
    const spec = {
      ...baseSpec(),
      primitives: [{ kind: 'summon-storm', target: 'zeus' }],
    };
    expect(ForgedToolSpecSchema.safeParse(spec).success).toBe(false);
  });

  it('rejects an unknown condition kind nested in a conditional', () => {
    const spec = baseSpec({
      primitives: [
        {
          kind: 'conditional',
          if: { kind: 'forever' },
          then: { kind: 'powerDelta', target: 'zeus', delta: -1 },
        } as unknown as ForgedToolSpec['primitives'][number],
      ],
    });
    expect(ForgedToolSpecSchema.safeParse(spec).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// materializeForgedTool (Step 1)
// ---------------------------------------------------------------------------

describe('materializeForgedTool', () => {
  it('cost is baseCost times every costTransform multiplier in the spec', () => {
    const spec = baseSpec({
      baseCost: 10,
      primitives: [
        { kind: 'costTransform', toolId: 'forged.0.test-bolt', multiplier: 2 },
        { kind: 'costTransform', toolId: 'forged.0.test-bolt', multiplier: 0.5 },
      ],
    });
    const tool = materializeForgedTool(spec, staticTools);
    const state = world();
    expect(tool.cost(state, 'zeus', {})).toBe(10);
  });

  it('a conditional primitive applies its effect only when the condition holds', () => {
    const spec = baseSpec({
      primitives: [
        {
          kind: 'conditional',
          if: { kind: 'powerBelow', agent: 'poseidon', value: 50 },
          then: { kind: 'powerDelta', target: 'poseidon', delta: -7 },
        },
      ],
    });
    const tool = materializeForgedTool(spec, staticTools);

    const low = world({ agents: { poseidon: agent({ id: 'poseidon', power: 10 }) } });
    const fired = tool.resolve(low, 'zeus', {}, rng);
    expect(fired).toHaveLength(1);
    expect(fired[0]?.type).toBe('power.changed');
    expect(fired[0]?.payload).toEqual({ agent: 'poseidon', delta: -7, reason: 'forged' });

    const high = world({ agents: { poseidon: agent({ id: 'poseidon', power: 90 }) } });
    expect(tool.resolve(high, 'zeus', {}, rng)).toEqual([]);
  });

  it('a bind primitive overrides the effect target regardless of the actor', () => {
    const spec = baseSpec({
      primitives: [
        {
          kind: 'bind',
          target: 'hades',
          effect: { kind: 'powerDelta', target: 'zeus', delta: -3 },
        },
      ],
    });
    const tool = materializeForgedTool(spec, staticTools);
    const events = tool.resolve(world(), 'zeus', {}, rng);
    expect(events).toEqual([
      expect.objectContaining({
        type: 'power.changed',
        payload: { agent: 'hades', delta: -3, reason: 'forged' },
      }),
    ]);
  });

  it('a delegate primitive invokes the delegate tool resolve with argOverrides', () => {
    const spec = baseSpec({
      primitives: [{ kind: 'delegate', toolId: 'smite', argOverrides: { target: 'poseidon' } }],
    });
    const tool = materializeForgedTool(spec, staticTools);
    const state = world({
      agents: {
        poseidon: agent({ id: 'poseidon', power: 50 }),
      },
    });
    const events = tool.resolve(state, 'zeus', {}, rng);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('power.changed');
    expect((events[0]?.payload as { agent: string; reason: string }).agent).toBe('poseidon');
    expect((events[0]?.payload as { reason: string }).reason).toBe('smitten');
  });

  it('a delegate primitive is a no-op when the toolId is unknown', () => {
    const spec = baseSpec({
      primitives: [{ kind: 'delegate', toolId: 'no-such-tool', argOverrides: {} }],
    });
    const tool = materializeForgedTool(spec, staticTools);
    expect(tool.resolve(world(), 'zeus', {}, rng)).toEqual([]);
  });

  it('a veil primitive rewrites visibility; without one, defaults to public', () => {
    const veiled = baseSpec({
      primitives: [{ kind: 'veil', visibility: { kind: 'private', agents: ['zeus'] } }],
    });
    expect(materializeForgedTool(veiled, staticTools).visibility(world(), 'zeus', {}, [])).toEqual({
      kind: 'private',
      agents: ['zeus'],
    });

    const unveiled = baseSpec();
    expect(
      materializeForgedTool(unveiled, staticTools).visibility(world(), 'zeus', {}, []),
    ).toEqual({ kind: 'public' });
  });

  it('resolve is bounded to 16 emitted events even with a large composite', () => {
    const spec = baseSpec({
      primitives: [
        {
          kind: 'conditional',
          if: { kind: 'always' },
          then: {
            kind: 'composite',
            effects: Array.from({ length: 20 }, () => ({
              kind: 'powerDelta' as const,
              target: 'zeus',
              delta: -1,
            })),
          },
        },
      ],
    });
    const tool = materializeForgedTool(spec, staticTools);
    const events = tool.resolve(
      world({ agents: { zeus: agent({ id: 'zeus' }) } }),
      'zeus',
      {},
      rng,
    );
    expect(events).toHaveLength(16);
  });
});

// ---------------------------------------------------------------------------
// checkTriggers (Step 1)
// ---------------------------------------------------------------------------

describe('checkTriggers', () => {
  it('fires a trigger once its condition becomes true, and expires it (one-shot)', () => {
    const state = world({
      agents: { poseidon: agent({ id: 'poseidon', location: 'thebes', power: 50 }) },
      activeTriggers: [
        {
          id: 'trigger.1',
          owner: 'zeus',
          toolId: 'forged.0.test-bolt',
          condition: { kind: 'atLocation', agent: 'poseidon', location: 'thebes' },
          effect: { kind: 'powerDelta', target: 'poseidon', delta: -4 },
          expiresTick: null,
        },
      ],
    });
    const events = checkTriggers(state, rng);
    expect(events.map((e) => e.type)).toEqual([
      'trigger.fired',
      'power.changed',
      'trigger.expired',
    ]);
    expect(events[1]?.payload).toEqual({ agent: 'poseidon', delta: -4, reason: 'forged' });
    expect(events[0]?.target).toBe('trigger.1');
    expect(events[2]?.target).toBe('trigger.1');
  });

  it('does not fire while its condition is false, and stays silent before expiresTick', () => {
    const state = world({
      tick: 2,
      agents: { poseidon: agent({ id: 'poseidon', location: 'olympus' }) },
      activeTriggers: [
        {
          id: 'trigger.2',
          owner: 'zeus',
          toolId: 'forged.0.test-bolt',
          condition: { kind: 'atLocation', agent: 'poseidon', location: 'thebes' },
          effect: { kind: 'powerDelta', target: 'poseidon', delta: -4 },
          expiresTick: 5,
        },
      ],
    });
    expect(checkTriggers(state, rng)).toEqual([]);
  });

  it('expires (without firing) once past expiresTick and the condition never held', () => {
    const state = world({
      tick: 6,
      agents: { poseidon: agent({ id: 'poseidon', location: 'olympus' }) },
      activeTriggers: [
        {
          id: 'trigger.3',
          owner: 'zeus',
          toolId: 'forged.0.test-bolt',
          condition: { kind: 'atLocation', agent: 'poseidon', location: 'thebes' },
          effect: { kind: 'powerDelta', target: 'poseidon', delta: -4 },
          expiresTick: 5,
        },
      ],
    });
    const events = checkTriggers(state, rng);
    expect(events).toEqual([
      expect.objectContaining({ type: 'trigger.expired', target: 'trigger.3' }),
    ]);
  });

  it('worst case: effect events are capped at 16 total (shared across every firing trigger), ' +
    'but trigger.fired/trigger.expired markers are exempt from that cap', () => {
    // Three triggers, each firing a 10-effect composite — 30 effect events uncapped, but only 16
    // may land; the 6 marker events (fired+expired per trigger) sit outside that budget, so the
    // call emits more than 16 events total (proving markers are genuinely exempt, not just
    // squeezed under the same ceiling).
    const bigComposite = {
      kind: 'composite' as const,
      effects: Array.from({ length: 10 }, () => ({
        kind: 'powerDelta' as const,
        target: 'poseidon',
        delta: -1,
      })),
    };
    const state = world({
      agents: { poseidon: agent({ id: 'poseidon', power: 100 }) },
      activeTriggers: ['a', 'b', 'c'].map((id) => ({
        id: `trigger.${id}`,
        owner: 'zeus',
        toolId: 'forged.0.test-bolt',
        condition: { kind: 'always' as const },
        effect: bigComposite,
        expiresTick: null,
      })),
    });

    const events = checkTriggers(state, rng);
    const effectEvents = events.filter((e) => e.type === 'power.changed');
    const markerEvents = events.filter(
      (e) => e.type === 'trigger.fired' || e.type === 'trigger.expired',
    );
    expect(effectEvents).toHaveLength(16);
    expect(markerEvents).toHaveLength(6); // 3 triggers x (fired + expired)
    expect(events.length).toBeGreaterThan(16); // markers pushed the total past the effect cap
  });
});

// ---------------------------------------------------------------------------
// projectForgedTools + engine integration
// ---------------------------------------------------------------------------

/** triad.json's Zeus, with `forge` added to his granted tools; everyone else unchanged. */
function forgeScenario(): Scenario {
  const scenario = goldenScenario();
  return {
    ...scenario,
    agents: scenario.agents.map((p) =>
      p.name === 'Zeus' ? { ...p, tools: [...p.tools, 'forge'] } : p,
    ),
  };
}

const TEST_BOLT_ARGS = {
  name: 'Test Bolt',
  description: 'Strikes a target for 7 power, unconditionally.',
  myth: 'Forged for a test.',
  primitives: [
    {
      kind: 'conditional',
      if: { kind: 'always' },
      then: { kind: 'powerDelta', target: 'poseidon', delta: -7 },
    },
  ],
  baseCost: 5,
  glyphSeed: 'seed-1',
};

describe('forging, end to end through the engine', () => {
  let repo: Repository;
  let promptDir: string;

  beforeEach(() => {
    repo = openRepository(':memory:');
    promptDir = mkdtempSync(join(tmpdir(), 'theogony-forged-'));
  });

  afterEach(() => {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('forging emits tool.forged and the forger can use the tool the very next tick', async () => {
    const scenario = forgeScenario();
    const tools = loadTools();
    const script: StubScript = {
      responses: {
        'zeus@0': { toolCalls: [{ name: 'forge', args: TEST_BOLT_ARGS }] },
        'zeus@1': { toolCalls: [{ name: 'forged.0.test-bolt', args: {} }] },
      },
      fallback: 'idle',
    };
    const provider = createStubProvider(script, createRng('forged-provider'));
    const engine = createEngine({
      repo,
      provider,
      rng: createRng(scenario.seed),
      logger: createLogger(() => {}),
      scenario,
      tools,
      promptDir,
    });

    await engine.step(); // tick 0: zeus forges
    await engine.step(); // tick 1: zeus uses the forged tool

    const events = repo.readBranch(scenario.id, engine.currentBranch(), 1);
    const forged = events.find((e) => e.type === 'tool.forged');
    expect(forged).toBeDefined();
    expect(forged?.actor).toBe('zeus');
    expect((forged?.payload as { spec: ForgedToolSpec }).spec.id).toBe('forged.0.test-bolt');

    const strike = events.find(
      (e) =>
        e.tick === 1 &&
        e.type === 'power.changed' &&
        (e.payload as { agent: string }).agent === 'poseidon' &&
        (e.payload as { reason: string }).reason === 'forged',
    );
    expect(strike).toBeDefined();
    expect((strike?.payload as { delta: number }).delta).toBe(-7);

    const resolved = events.find(
      (e) =>
        e.tick === 1 &&
        e.type === 'action.resolved' &&
        (e.payload as { tool: string }).tool === 'forged.0.test-bolt',
    );
    expect(resolved).toBeDefined();
    expect((resolved?.payload as { outcome: string }).outcome).toBe('ok');
  });

  it('projectForgedTools materializes a spec straight from the log, without WorldState carrying it', () => {
    const events = [
      {
        runId: 'r',
        branchId: 'b',
        tick: 0,
        seq: 0,
        type: 'tool.forged',
        actor: 'zeus',
        target: 'forged.0.test-bolt',
        location: null,
        visibility: { kind: 'public' as const },
        payload: { agent: 'zeus', spec: { ...baseSpec(), name: TEST_BOLT_ARGS.name } },
        intervention: false,
      },
    ];
    const merged = projectForgedTools(events, staticTools);
    expect(merged.has('forged.0.test-bolt')).toBe(true);
    expect(merged.size).toBe(staticTools.size + 1);
  });

  it('Important 7: a malformed tool.forged payload is skipped, not thrown — matching ' +
    "foldWorld's tolerant-skip treatment of the same event type", () => {
    const events = [
      {
        runId: 'r',
        branchId: 'b',
        tick: 0,
        seq: 0,
        type: 'tool.forged',
        actor: 'zeus',
        target: 'forged.0.test-bolt',
        location: null,
        visibility: { kind: 'public' as const },
        // The pre-Task-13 speculative payload shape (`{agent, tool}`, a bare tool id) — not a
        // full ForgedToolSpec, so `ForgedToolSpecSchema.safeParse` fails on it.
        payload: { agent: 'zeus', tool: 'send-message' },
        intervention: false,
      },
      {
        runId: 'r',
        branchId: 'b',
        tick: 1,
        seq: 0,
        type: 'tool.forged',
        actor: 'hera',
        target: 'forged.1.test-good',
        location: null,
        visibility: { kind: 'public' as const },
        payload: { agent: 'hera', spec: { ...baseSpec(), id: 'forged.1.test-good' } },
        intervention: false,
      },
    ];
    let merged: ReturnType<typeof projectForgedTools> | undefined;
    expect(() => {
      merged = projectForgedTools(events, staticTools);
    }).not.toThrow();
    // The malformed event is skipped entirely; the well-formed one right after it still lands —
    // one bad row doesn't poison the whole projection.
    expect(merged?.has('forged.0.test-bolt')).toBe(false);
    expect(merged?.has('forged.1.test-good')).toBe(true);
    expect(merged?.size).toBe(staticTools.size + 1);
  });
});

// ---------------------------------------------------------------------------
// Replay determinism (Step 1): fork a branch that includes a forge action, replay both, compare.
// ---------------------------------------------------------------------------

describe('forging replay determinism', () => {
  let repo: Repository;
  let promptDir: string;

  beforeEach(() => {
    repo = openRepository(':memory:');
    promptDir = mkdtempSync(join(tmpdir(), 'theogony-forged-fork-'));
  });

  afterEach(() => {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('branches replayed with the SAME script (including a forge action) are byte-identical from the fork tick on', async () => {
    const scenario = forgeScenario();
    const tools = loadTools();
    const script: StubScript = {
      responses: {
        'zeus@0': { toolCalls: [{ name: 'forge', args: TEST_BOLT_ARGS }] },
        'zeus@2': { toolCalls: [{ name: 'forged.0.test-bolt', args: {} }] },
      },
      fallback: 'idle',
    };
    const provider = createStubProvider(script, createRng('forged-fork-provider'));

    const engine = createEngine({
      repo,
      provider,
      rng: createRng(scenario.seed),
      logger: createLogger(() => {}),
      scenario,
      tools,
      promptDir,
    });

    await engine.step(); // tick 0: forge
    await engine.step(); // tick 1
    const rootBranch = engine.currentBranch();
    const forkId = engine.fork(2, 'forge-fork');

    await engine.step(); // parent tick 2: uses the forged tool
    await engine.step(); // parent tick 3

    // Per fork-equivalence.test.ts's doc comment: a freshly forked branch has no `tick_state` of
    // its own, so reaching the same absolute tick on it takes the SAME NUMBER of step() calls as
    // a from-scratch run would — ticks below the fork point are fast no-ops that just catch up
    // through the parent's chain (`Repository.readTick` resolves ancestry), and only at/after the
    // fork point does the branch compute independently.
    engine.useBranch(forkId);
    await engine.step(); // fork tick 0 (chain no-op)
    await engine.step(); // fork tick 1 (chain no-op)
    await engine.step(); // fork tick 2 (independent resolution, same script)
    await engine.step(); // fork tick 3

    const parentEvents = repo.readBranch(scenario.id, rootBranch, 3);
    const childEvents = repo.readBranch(scenario.id, forkId, 3);

    expect(serializeEventsIgnoringBranch(ticksInRange(parentEvents, 0, 1))).toBe(
      serializeEventsIgnoringBranch(ticksInRange(childEvents, 0, 1)),
    );
    expect(serializeEventsIgnoringBranch(ticksInRange(parentEvents, 2, 3))).toBe(
      serializeEventsIgnoringBranch(ticksInRange(childEvents, 2, 3)),
    );

    // The forged tool's effect actually landed identically on both branches.
    const strikeOn = (events: typeof parentEvents) =>
      events.find(
        (e) =>
          e.tick === 2 &&
          e.type === 'power.changed' &&
          (e.payload as { reason: string }).reason === 'forged',
      );
    expect(strikeOn(parentEvents)).toBeDefined();
    expect(strikeOn(childEvents)).toBeDefined();
  });
});
