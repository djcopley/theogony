import { describe, expect, it } from 'vitest';
import type { Scenario, SimEvent } from '../src/index.js';
import { projectTrust } from '../src/index.js';

function scenario(overrides: Partial<Scenario> = {}): Scenario {
  return {
    id: 'trust-test',
    name: 'Trust Test',
    seed: 'seed',
    agents: [persona('Zeus'), persona('Poseidon'), persona('Hades')],
    locations: {
      olympus: { name: 'Olympus', connections: {}, capacity: null, properties: {}, population: 0 },
      thebes: { name: 'Thebes', connections: {}, capacity: null, properties: {}, population: 1000 },
    },
    trust: {
      zeus: { poseidon: 0.2, hades: 0 },
      poseidon: { zeus: 0.2, hades: 0 },
      hades: { zeus: 0, poseidon: 0 },
    },
    propheciesInFlight: [],
    maxConcurrentAgents: 8,
    tokenCeiling: null,
    agentsPerTick: 3,
    reflectEveryNTicks: 5,
    ...overrides,
  };
}

function persona(name: string): Scenario['agents'][number] {
  return {
    name,
    domain: 'test',
    faction: 'test',
    prompt: `You are ${name}.`,
    tools: [],
    modelTier: 'stub',
    icon: '*',
    startingPower: 100,
    startingTrust: {},
    startingLocation: 'olympus',
  };
}

function ev(partial: Partial<SimEvent> & Pick<SimEvent, 'type' | 'tick' | 'seq'>): SimEvent {
  return {
    runId: 'run',
    branchId: 'branch',
    actor: null,
    target: null,
    location: null,
    visibility: { kind: 'public' },
    payload: {},
    intervention: false,
    ...partial,
  };
}

describe('projectTrust', () => {
  it('seeds from scenario.trust', () => {
    const s = scenario();
    const matrix = projectTrust(s, []);
    expect(matrix.trust).toEqual(s.trust);
    expect(matrix.debt).toEqual({});
  });

  it('witnessed oath.upheld moves every witness +0.1 toward the oath swearer', () => {
    const s = scenario();
    const events: SimEvent[] = [
      ev({
        type: 'oath.sworn',
        tick: 0,
        seq: 0,
        actor: 'zeus',
        payload: { id: 'oath_0_zeus', sworn_to: 'poseidon', condition: 'alliance', penalty: 10 },
      }),
      ev({
        type: 'oath.upheld',
        tick: 1,
        seq: 0,
        target: 'oath_0_zeus',
        visibility: { kind: 'public' },
      }),
    ];
    const matrix = projectTrust(s, events);
    expect(matrix.trust.poseidon?.zeus).toBeCloseTo(0.3);
    expect(matrix.trust.hades?.zeus).toBeCloseTo(0.1);
    // Zeus witnesses his own upheld oath too (actor is always a witness — visibleTo).
    expect(matrix.trust.zeus?.zeus).toBeCloseTo(0.1);
  });

  it('witnessed oath.broken moves every witness -0.3 toward the oath swearer', () => {
    const s = scenario();
    const events: SimEvent[] = [
      ev({
        type: 'oath.sworn',
        tick: 0,
        seq: 0,
        actor: 'hades',
        payload: { id: 'oath_0_hades', sworn_to: null, condition: 'never yield', penalty: 5 },
      }),
      ev({ type: 'oath.broken', tick: 1, seq: 0, target: 'oath_0_hades' }),
    ];
    const matrix = projectTrust(s, events);
    expect(matrix.trust.zeus?.hades).toBeCloseTo(-0.3);
    expect(matrix.trust.poseidon?.hades).toBeCloseTo(-0.3);
  });

  it('a location-scoped oath event only moves trust for witnesses actually present', () => {
    const s = scenario();
    const events: SimEvent[] = [
      ev({
        type: 'agent.moved',
        tick: 0,
        seq: 0,
        actor: 'poseidon',
        visibility: { kind: 'public' },
        payload: { from: 'olympus', to: 'thebes' },
      }),
      ev({
        type: 'oath.sworn',
        tick: 0,
        seq: 1,
        actor: 'zeus',
        payload: { id: 'oath_0_zeus', sworn_to: null, condition: 'test', penalty: 1 },
      }),
      ev({
        type: 'oath.upheld',
        tick: 1,
        seq: 0,
        target: 'oath_0_zeus',
        visibility: { kind: 'location', location: 'olympus' },
      }),
    ];
    const matrix = projectTrust(s, events);
    // Zeus stayed at olympus (his starting location) and never moved, so he witnessed it.
    expect(matrix.trust.zeus?.zeus).toBeCloseTo(0.1);
    // Poseidon moved to thebes before the oath.upheld event, so he did not witness it.
    expect(matrix.trust.poseidon?.zeus ?? 0).toBeCloseTo(0.2);
  });

  it('being smitten moves the victim -0.4 toward the smiter, unwitnessed', () => {
    const s = scenario();
    const events: SimEvent[] = [
      ev({
        type: 'power.changed',
        tick: 0,
        seq: 0,
        actor: 'zeus',
        target: 'poseidon',
        visibility: { kind: 'public' },
        payload: { agent: 'poseidon', delta: -8, reason: 'smitten' },
      }),
    ];
    const matrix = projectTrust(s, events);
    expect(matrix.trust.poseidon?.zeus).toBeCloseTo(-0.2); // 0.2 - 0.4
  });

  it('a power.changed with a different reason does not move trust', () => {
    const s = scenario();
    const events: SimEvent[] = [
      ev({
        type: 'power.changed',
        tick: 0,
        seq: 0,
        actor: 'zeus',
        payload: { agent: 'poseidon', delta: -8, reason: 'tool-cost' },
      }),
    ];
    const matrix = projectTrust(s, events);
    expect(matrix.trust.poseidon?.zeus).toBeCloseTo(0.2);
  });

  it("bless in a god's top-worship region moves that god +0.05 toward the blesser", () => {
    const s = scenario();
    const events: SimEvent[] = [
      // Only zeus holds any worship share anywhere, so thebes is his top-worship region and
      // neither poseidon nor hades (0 share everywhere) has one at all.
      ev({
        type: 'mortal.worship',
        tick: 0,
        seq: 0,
        visibility: { kind: 'hidden' },
        payload: { location: 'thebes', worship: { zeus: 1 } },
      }),
      ev({
        type: 'worship.blessed',
        tick: 1,
        seq: 0,
        actor: 'poseidon',
        visibility: { kind: 'location', location: 'thebes' },
        payload: { location: 'thebes' },
      }),
    ];
    const matrix = projectTrust(s, events);
    expect(matrix.trust.zeus?.poseidon).toBeCloseTo(0.25); // 0.2 + 0.05
    expect(matrix.trust.hades?.poseidon ?? 0).toBeCloseTo(0);
  });

  it("bless somewhere that is NOT a god's top-worship region does not move that god's trust", () => {
    const s = scenario();
    const events: SimEvent[] = [
      ev({
        type: 'mortal.worship',
        tick: 0,
        seq: 0,
        visibility: { kind: 'hidden' },
        payload: { location: 'thebes', worship: { zeus: 1 } },
      }),
      ev({
        type: 'worship.blessed',
        tick: 1,
        seq: 0,
        actor: 'poseidon',
        visibility: { kind: 'location', location: 'olympus' },
        payload: { location: 'olympus' },
      }),
    ];
    const matrix = projectTrust(s, events);
    expect(matrix.trust.zeus?.poseidon).toBeCloseTo(0.2); // unchanged
  });

  it('clamps trust at +1 and -1', () => {
    const s = scenario({
      trust: { zeus: { poseidon: 0.95 }, poseidon: { zeus: -0.9 }, hades: {} },
    });
    const upheld: SimEvent[] = [
      ev({
        type: 'oath.sworn',
        tick: 0,
        seq: 0,
        actor: 'poseidon',
        payload: { id: 'oath_a', sworn_to: null, condition: 'c', penalty: 1 },
      }),
      ...Array.from({ length: 5 }, (_, i) =>
        ev({ type: 'oath.upheld', tick: i + 1, seq: 0, target: 'oath_a' }),
      ),
    ];
    const upMatrix = projectTrust(s, upheld);
    expect(upMatrix.trust.zeus?.poseidon).toBe(1);

    const broken: SimEvent[] = [
      ev({
        type: 'oath.sworn',
        tick: 0,
        seq: 0,
        actor: 'zeus',
        payload: { id: 'oath_b', sworn_to: null, condition: 'c', penalty: 1 },
      }),
      ...Array.from({ length: 5 }, (_, i) =>
        ev({ type: 'oath.broken', tick: i + 1, seq: 0, target: 'oath_b' }),
      ),
    ];
    const downMatrix = projectTrust(s, broken);
    expect(downMatrix.trust.poseidon?.zeus).toBe(-1);
  });

  it('message.sent with payload.favor === true adds +1 debt from recipient toward sender', () => {
    const s = scenario();
    const events: SimEvent[] = [
      ev({
        type: 'message.sent',
        tick: 0,
        seq: 0,
        actor: 'zeus',
        visibility: { kind: 'private', agents: ['poseidon'] },
        payload: {
          from: 'zeus',
          to: 'poseidon',
          body: 'a favor',
          provenance: 'genuine',
          favor: true,
        },
      }),
    ];
    const matrix = projectTrust(s, events);
    expect(matrix.debt.poseidon?.zeus).toBe(1);
    // Debt is a separate ledger — trust itself is untouched.
    expect(matrix.trust.poseidon?.zeus).toBeCloseTo(0.2);
  });

  it('a message.sent without payload.favor does not create debt', () => {
    const s = scenario();
    const events: SimEvent[] = [
      ev({
        type: 'message.sent',
        tick: 0,
        seq: 0,
        actor: 'zeus',
        visibility: { kind: 'private', agents: ['poseidon'] },
        payload: { from: 'zeus', to: 'poseidon', body: 'hi', provenance: 'genuine' },
      }),
    ];
    const matrix = projectTrust(s, events);
    expect(matrix.debt.poseidon?.zeus ?? 0).toBe(0);
  });

  it('divine interventions never move trust, of any kind', () => {
    const s = scenario();
    const events: SimEvent[] = [
      ev({
        type: 'power.changed',
        tick: 0,
        seq: 0,
        actor: 'zeus',
        visibility: { kind: 'public' },
        payload: { agent: 'poseidon', delta: -8, reason: 'smitten' },
        intervention: true,
      }),
    ];
    const matrix = projectTrust(s, events);
    expect(matrix.trust.poseidon?.zeus).toBeCloseTo(0.2); // unchanged from seed
  });
});
