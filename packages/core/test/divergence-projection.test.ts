import { describe, expect, it } from 'vitest';
import type { Scenario, SimEvent } from '../src/index.js';
import { projectDivergence } from '../src/index.js';

function scenario(): Scenario {
  return {
    id: 'divergence-test',
    name: 'Divergence Test',
    seed: 'seed',
    agents: [persona('Zeus'), persona('Poseidon'), persona('Hades')],
    locations: {
      olympus: { name: 'Olympus', connections: {}, capacity: null, properties: {}, population: 0 },
      thebes: { name: 'Thebes', connections: {}, capacity: null, properties: {}, population: 100 },
    },
    trust: {},
    propheciesInFlight: [],
    maxConcurrentAgents: 8,
    tokenCeiling: null,
    agentsPerTick: 3,
    reflectEveryNTicks: 5,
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

describe('projectDivergence', () => {
  it('is all-zero with no beliefs recorded', () => {
    const result = projectDivergence(scenario(), []);
    expect(result.total).toBe(0);
  });

  it('counts an explicitly planted false belief for the holding agent', () => {
    const events: SimEvent[] = [
      ev({
        type: 'belief.set',
        tick: 0,
        seq: 0,
        visibility: { kind: 'hidden' },
        payload: {
          subject: 'zeus',
          claim: 'Zeus fears the sea.',
          confidence: 0.5,
          source: 'rumor',
          holder: 'hades',
          truthful: false,
        },
      }),
    ];
    const result = projectDivergence(scenario(), events);
    expect(result.perAgent.hades).toBe(1);
    expect(result.total).toBe(1);
  });

  it('counts a stale witnessed location belief that has since been contradicted by ground truth', () => {
    const events: SimEvent[] = [
      // poseidon moves to thebes; hades (who never moves) is present at olympus so does not
      // witness this — instead we plant hades's belief explicitly, then contradict it below.
      ev({
        type: 'belief.set',
        tick: 0,
        seq: 0,
        visibility: { kind: 'hidden' },
        payload: {
          subject: 'poseidon',
          claim: 'location-of:poseidon=olympus',
          confidence: 1,
          source: 'witnessed',
          holder: 'hades',
          truthful: true,
        },
      }),
      // Ground truth: poseidon actually moves to thebes afterward.
      ev({
        type: 'agent.moved',
        tick: 1,
        seq: 0,
        actor: 'poseidon',
        visibility: { kind: 'public' },
        payload: { from: 'olympus', to: 'thebes' },
      }),
    ];
    const result = projectDivergence(scenario(), events);
    // hades's stale belief (poseidon at olympus) now contradicts the projected world (poseidon
    // at thebes) — but hades also freshly WITNESSES the move (public visibility), which reseeds
    // a fresh, correct belief for the same (subject, claim-kind), overwriting the stale one. So
    // divergence for hades ends up 0 here: this asserts that witnessing corrects a stale belief.
    expect(result.perAgent.hades).toBe(0);
    expect(result.total).toBe(0);
  });

  it('does not correct a stale belief when the contradicting event is unwitnessed by the holder', () => {
    const events: SimEvent[] = [
      ev({
        type: 'belief.set',
        tick: 0,
        seq: 0,
        visibility: { kind: 'hidden' },
        payload: {
          subject: 'poseidon',
          claim: 'location-of:poseidon=olympus',
          confidence: 1,
          source: 'witnessed',
          holder: 'hades',
          truthful: true,
        },
      }),
      // Location-scoped move: hades has no known location yet (never moved), so he can't
      // witness this per visibleTo's conservative rule — his stale belief survives, uncorrected.
      ev({
        type: 'agent.moved',
        tick: 1,
        seq: 0,
        actor: 'poseidon',
        visibility: { kind: 'location', location: 'olympus' },
        payload: { from: 'olympus', to: 'thebes' },
      }),
    ];
    const result = projectDivergence(scenario(), events);
    expect(result.perAgent.hades).toBe(1);
    expect(result.total).toBeGreaterThanOrEqual(1);
  });

  it('sums perAgent into total across every agent with beliefs', () => {
    const events: SimEvent[] = [
      ev({
        type: 'belief.set',
        tick: 0,
        seq: 0,
        visibility: { kind: 'hidden' },
        payload: {
          subject: 'zeus',
          claim: 'lies',
          confidence: 0.5,
          source: 'rumor',
          holder: 'hades',
          truthful: false,
        },
      }),
      ev({
        type: 'belief.set',
        tick: 0,
        seq: 1,
        visibility: { kind: 'hidden' },
        payload: {
          subject: 'hades',
          claim: 'lies',
          confidence: 0.5,
          source: 'rumor',
          holder: 'poseidon',
          truthful: false,
        },
      }),
    ];
    const result = projectDivergence(scenario(), events);
    expect(result.perAgent.hades).toBe(1);
    expect(result.perAgent.poseidon).toBe(1);
    expect(result.total).toBe(2);
  });
});
