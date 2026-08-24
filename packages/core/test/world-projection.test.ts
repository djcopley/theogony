import { describe, expect, it } from 'vitest';
import type { Scenario, SimEvent } from '../src/index.js';
import { foldWorld, projectWorld, visibleTo } from '../src/index.js';

function scenario(): Scenario {
  return {
    id: 'proj-test',
    name: 'Projection Test',
    seed: 'seed',
    agents: [
      {
        name: 'Zeus',
        domain: 'sky',
        faction: 'olympians',
        prompt: 'You are Zeus.',
        tools: ['smite', 'speak'],
        modelTier: 'stub',
        icon: 'z',
        startingPower: 100,
        startingTrust: {},
        startingLocation: 'olympus',
      },
      {
        name: 'Poseidon',
        domain: 'sea',
        faction: 'olympians',
        prompt: 'You are Poseidon.',
        tools: ['travel'],
        modelTier: 'stub',
        icon: 'p',
        startingPower: 90,
        startingTrust: {},
        startingLocation: 'olympus',
      },
    ],
    locations: {
      olympus: {
        name: 'Olympus',
        connections: { thebes: 1 },
        capacity: null,
        properties: {},
        population: 0,
      },
      thebes: {
        name: 'Thebes',
        connections: { olympus: 1 },
        capacity: null,
        properties: {},
        population: 1000,
      },
    },
    trust: {},
    propheciesInFlight: [],
    maxConcurrentAgents: 8,
    tokenCeiling: null,
    agentsPerTick: 2,
  };
}

function baseEvent(overrides: Partial<SimEvent>): SimEvent {
  return {
    runId: 'r',
    branchId: 'b',
    tick: 0,
    seq: 0,
    type: 'noop',
    actor: null,
    target: null,
    location: null,
    visibility: { kind: 'hidden' },
    payload: {},
    intervention: false,
    ...overrides,
  };
}

describe('projectWorld', () => {
  it('equals the scenario initial state when given no events', () => {
    const s = scenario();
    const world = projectWorld(s, []);
    expect(world.tick).toBe(0);
    expect(world.agents.zeus).toMatchObject({ power: 100, location: 'olympus', alive: true });
    expect(world.agents.poseidon).toMatchObject({ power: 90, location: 'olympus', alive: true });
    expect(world.locations.thebes?.population).toBe(1000);
    expect(world.oaths).toEqual([]);
    expect(world.activeTriggers).toEqual([]);
  });

  it('folds a scripted event list to the expected state', () => {
    const s = scenario();
    const events: SimEvent[] = [
      baseEvent({
        tick: 1,
        seq: 0,
        type: 'agent.moved',
        actor: 'poseidon',
        payload: { from: 'olympus', to: 'thebes' },
        visibility: { kind: 'public' },
      }),
      baseEvent({
        tick: 1,
        seq: 1,
        type: 'power.changed',
        actor: 'zeus',
        target: 'poseidon',
        payload: { agent: 'poseidon', delta: -15, reason: 'smitten' },
        visibility: { kind: 'public' },
      }),
      baseEvent({
        tick: 1,
        seq: 2,
        type: 'oath.sworn',
        actor: 'zeus',
        target: 'oath_1_zeus',
        payload: {
          id: 'oath_1_zeus',
          sworn_to: 'poseidon',
          condition: 'never flood olympus',
          penalty: 10,
        },
        visibility: { kind: 'public' },
      }),
    ];

    const world = projectWorld(s, events);
    expect(world.tick).toBe(1);
    expect(world.agents.poseidon).toMatchObject({ location: 'thebes', power: 75 });
    expect(world.oaths).toEqual([
      {
        id: 'oath_1_zeus',
        sworn_by: 'zeus',
        sworn_to: 'poseidon',
        tick_sworn: 1,
        condition: 'never flood olympus',
        penalty: 10,
        status: 'active',
      },
    ]);
  });

  it('death: power dropping to zero-or-below is reflected via a separate agent.died event, and clamps at 0', () => {
    const s = scenario();
    const events: SimEvent[] = [
      baseEvent({
        tick: 1,
        seq: 0,
        type: 'power.changed',
        actor: 'zeus',
        target: 'poseidon',
        payload: { agent: 'poseidon', delta: -95, reason: 'smitten' },
        visibility: { kind: 'public' },
      }),
      baseEvent({
        tick: 1,
        seq: 1,
        type: 'agent.died',
        actor: 'zeus',
        target: 'poseidon',
        payload: {},
        visibility: { kind: 'public' },
      }),
    ];
    const world = projectWorld(s, events);
    // Clamped at 0, not left at the raw -5 the delta implies: `power` is never negative in a
    // projected WorldState (Task 7, Spec §10 invariant (a)) — `agent.died` is what actually
    // marks the kill, computed separately from the unclamped delta.
    expect(world.agents.poseidon?.power).toBe(0);
    expect(world.agents.poseidon?.alive).toBe(false);
  });

  it('is idempotent: folding the same list twice from scratch gives identical results', () => {
    const s = scenario();
    const events: SimEvent[] = [
      baseEvent({
        tick: 1,
        seq: 0,
        type: 'agent.moved',
        actor: 'poseidon',
        payload: { from: 'olympus', to: 'thebes' },
        visibility: { kind: 'public' },
      }),
    ];
    const first = projectWorld(s, events);
    const second = projectWorld(s, events);
    expect(second).toEqual(first);
  });

  it('tool.forged: a malformed/old-shape payload is skipped (state unchanged), not thrown', () => {
    const s = scenario();
    const before = projectWorld(s, []);
    // The pre-Task-13 speculative payload shape (`{agent, tool}`, a bare tool id) — no longer
    // valid against ToolForgedPayloadSchema (which requires a full ForgedToolSpec `spec`).
    const malformed = baseEvent({
      tick: 1,
      seq: 0,
      type: 'tool.forged',
      actor: 'zeus',
      payload: { agent: 'zeus', tool: 'send-message' },
    });
    expect(() => foldWorld(before, malformed)).not.toThrow();
    const after = foldWorld(before, malformed);
    expect(after.agents.zeus?.tools).toEqual(before.agents.zeus?.tools);
    // Unrecognised/unparseable payload shapes still advance `tick`, same as any other event —
    // only the tool-grant side effect is skipped.
    expect(after.tick).toBe(1);
  });

  it('trigger.set: a malformed payload is skipped (state unchanged), not thrown', () => {
    const s = scenario();
    const before = projectWorld(s, []);
    // Missing `effect` (added alongside `condition` in Task 13's fix round 1 — see TriggerState's
    // doc comment, core/state.ts) — an old/malformed trigger.set must not crash a replay.
    const malformed = baseEvent({
      tick: 1,
      seq: 0,
      type: 'trigger.set',
      actor: 'zeus',
      payload: {
        id: 'trigger.1',
        owner: 'zeus',
        toolId: 'forged.0.test-bolt',
        condition: { kind: 'always' },
        expiresTick: null,
      },
    });
    expect(() => foldWorld(before, malformed)).not.toThrow();
    const after = foldWorld(before, malformed);
    expect(after.activeTriggers).toEqual(before.activeTriggers);
    expect(after.tick).toBe(1);
  });

  it('agent.adjusted: revokeTool removes the tool, grantTool adds it, modelTier overwrites the tier', () => {
    const s = scenario();
    const before = projectWorld(s, []);
    expect(before.agents.zeus?.tools).toEqual(['smite', 'speak']);
    expect(before.agents.zeus?.modelTier).toBe('stub');

    const revoke = baseEvent({
      tick: 1,
      seq: 0,
      type: 'agent.adjusted',
      target: 'zeus',
      visibility: { kind: 'public' },
      payload: { agent: 'zeus', revokeTool: 'smite' },
    });
    const afterRevoke = foldWorld(before, revoke);
    expect(afterRevoke.agents.zeus?.tools).toEqual(['speak']);

    const grant = baseEvent({
      tick: 2,
      seq: 0,
      type: 'agent.adjusted',
      target: 'zeus',
      visibility: { kind: 'public' },
      payload: { agent: 'zeus', grantTool: 'travel' },
    });
    const afterGrant = foldWorld(afterRevoke, grant);
    expect(afterGrant.agents.zeus?.tools).toEqual(['speak', 'travel']);

    const tier = baseEvent({
      tick: 3,
      seq: 0,
      type: 'agent.adjusted',
      target: 'zeus',
      visibility: { kind: 'public' },
      payload: { agent: 'zeus', modelTier: 'best' },
    });
    const afterTier = foldWorld(afterGrant, tier);
    expect(afterTier.agents.zeus?.modelTier).toBe('best');
    // tools untouched by a tier-only adjustment
    expect(afterTier.agents.zeus?.tools).toEqual(['speak', 'travel']);
  });

  it('agent.adjusted: a malformed payload is skipped (state unchanged), not thrown', () => {
    const s = scenario();
    const before = projectWorld(s, []);
    const malformed = baseEvent({
      tick: 1,
      seq: 0,
      type: 'agent.adjusted',
      payload: { revokeTool: 42 },
    });
    expect(() => foldWorld(before, malformed)).not.toThrow();
    const after = foldWorld(before, malformed);
    expect(after.agents.zeus).toEqual(before.agents.zeus);
    expect(after.tick).toBe(1);
  });

  it('does not mutate its input state', () => {
    const s = scenario();
    const initial = projectWorld(s, []);
    const snapshotPower = initial.agents.zeus?.power;
    foldWorld(
      initial,
      baseEvent({
        tick: 1,
        type: 'power.changed',
        actor: 'zeus',
        payload: { agent: 'zeus', delta: -10, reason: 'tool-cost' },
      }),
    );
    expect(initial.agents.zeus?.power).toBe(snapshotPower);
  });
});

describe('visibleTo', () => {
  const s = scenario();
  const worldAt = (tick: number) =>
    projectWorld(s, [
      baseEvent({
        tick,
        seq: 0,
        type: 'agent.moved',
        actor: 'poseidon',
        payload: { from: 'olympus', to: 'thebes' },
        visibility: { kind: 'public' },
      }),
    ]);

  it('includes public events, excludes hidden, includes own-actor events', () => {
    const events: SimEvent[] = [
      baseEvent({
        tick: 0,
        seq: 0,
        type: 'speech.public',
        actor: 'zeus',
        visibility: { kind: 'public' },
      }),
      baseEvent({
        tick: 0,
        seq: 1,
        type: 'tick.phase',
        actor: null,
        visibility: { kind: 'hidden' },
      }),
      baseEvent({
        tick: 0,
        seq: 2,
        type: 'action.declared',
        actor: 'poseidon',
        visibility: { kind: 'hidden' },
      }),
    ];
    const seen = visibleTo('zeus', events, worldAt);
    expect(seen.map((e) => e.type)).toEqual(['speech.public']);
  });

  it('includes private events listing the agent and excludes ones that do not', () => {
    const events: SimEvent[] = [
      baseEvent({
        tick: 0,
        seq: 0,
        type: 'message.sent',
        actor: 'poseidon',
        visibility: { kind: 'private', agents: ['zeus'] },
      }),
      baseEvent({
        tick: 0,
        seq: 1,
        type: 'message.sent',
        actor: 'poseidon',
        visibility: { kind: 'private', agents: ['hades'] },
      }),
    ];
    const seen = visibleTo('zeus', events, worldAt);
    expect(seen).toHaveLength(1);
    expect(seen[0]?.visibility).toEqual({ kind: 'private', agents: ['zeus'] });
  });

  it('includes location events only for agents present at that location at that tick', () => {
    // At tick 0 poseidon has already moved to thebes (per worldAt); zeus is still at olympus.
    const events: SimEvent[] = [
      baseEvent({
        tick: 0,
        seq: 0,
        type: 'speech.public',
        actor: 'poseidon',
        visibility: { kind: 'location', location: 'thebes' },
      }),
      baseEvent({
        tick: 0,
        seq: 1,
        type: 'speech.public',
        actor: 'poseidon',
        visibility: { kind: 'location', location: 'olympus' },
      }),
    ];
    const seenByZeus = visibleTo('zeus', events, worldAt);
    // Zeus is at olympus at tick 0: he hears the olympus speech (present there) but not the
    // thebes one (poseidon, who moved there, is the only one present).
    expect(seenByZeus.map((e) => e.visibility)).toEqual([
      { kind: 'location', location: 'olympus' },
    ]);

    const seenByPoseidon = visibleTo('poseidon', events, worldAt);
    // poseidon hears both: the thebes one by location, the olympus one because it's his own event.
    expect(seenByPoseidon).toHaveLength(2);
  });
});
