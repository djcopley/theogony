import { describe, expect, it } from 'vitest';
import type { Scenario, SimEvent } from '../src/index.js';
import { projectWorship } from '../src/index.js';

function scenario(): Scenario {
  return {
    id: 'worship-test',
    name: 'Worship Test',
    seed: 'seed',
    agents: [persona('Zeus'), persona('Poseidon')],
    locations: {
      olympus: { name: 'Olympus', connections: {}, capacity: null, properties: {}, population: 0 },
      thebes: { name: 'Thebes', connections: {}, capacity: null, properties: {}, population: 900 },
      sparta: { name: 'Sparta', connections: {}, capacity: null, properties: {}, population: 100 },
    },
    trust: {},
    propheciesInFlight: [],
    maxConcurrentAgents: 8,
    tokenCeiling: null,
    agentsPerTick: 2,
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
    visibility: { kind: 'hidden' },
    payload: {},
    intervention: false,
    ...partial,
  };
}

describe('projectWorship', () => {
  it("byRegion matches the mortal sim's emitted worship shares directly", () => {
    const events: SimEvent[] = [
      ev({
        type: 'mortal.worship',
        tick: 0,
        seq: 0,
        payload: { location: 'thebes', worship: { zeus: 0.6, poseidon: 0.4 } },
      }),
      ev({
        type: 'mortal.worship',
        tick: 0,
        seq: 1,
        payload: { location: 'sparta', worship: { zeus: 0.2, poseidon: 0.8 } },
      }),
    ];
    const result = projectWorship(scenario(), events);
    expect(result.byRegion.thebes).toEqual({ zeus: 0.6, poseidon: 0.4 });
    expect(result.byRegion.sparta).toEqual({ zeus: 0.2, poseidon: 0.8 });
    // olympus never got a mortal.worship event, so it has no worship at all (default {}).
    expect(result.byRegion.olympus).toEqual({});
  });

  it('a later mortal.worship for the same location replaces (not merges with) the prior one', () => {
    const events: SimEvent[] = [
      ev({
        type: 'mortal.worship',
        tick: 0,
        seq: 0,
        payload: { location: 'thebes', worship: { zeus: 0.5, poseidon: 0.5 } },
      }),
      ev({
        type: 'mortal.worship',
        tick: 1,
        seq: 0,
        payload: { location: 'thebes', worship: { zeus: 1 } },
      }),
    ];
    const result = projectWorship(scenario(), events);
    expect(result.byRegion.thebes).toEqual({ zeus: 1 });
  });

  it('total is the population-weighted share across mortal regions, summing to 1', () => {
    const events: SimEvent[] = [
      // thebes (pop 900): all zeus. sparta (pop 100): all poseidon.
      ev({
        type: 'mortal.worship',
        tick: 0,
        seq: 0,
        payload: { location: 'thebes', worship: { zeus: 1 } },
      }),
      ev({
        type: 'mortal.worship',
        tick: 0,
        seq: 1,
        payload: { location: 'sparta', worship: { poseidon: 1 } },
      }),
    ];
    const result = projectWorship(scenario(), events);
    expect(result.total.zeus).toBeCloseTo(0.9);
    expect(result.total.poseidon).toBeCloseTo(0.1);
    expect(result.total.zeus + result.total.poseidon).toBeCloseTo(1);
  });

  it('a region with no population contributes no weight to total, even if it has worship', () => {
    const events: SimEvent[] = [
      // olympus has population 0 — its worship (if it somehow had any) mustn't count. thebes
      // (population 900) got no mortal.worship event at all, so it counts toward the population
      // denominator with zero worship recorded — diluting sparta's 100%-poseidon share.
      ev({
        type: 'mortal.worship',
        tick: 0,
        seq: 0,
        payload: { location: 'olympus', worship: { zeus: 1 } },
      }),
      ev({
        type: 'mortal.worship',
        tick: 0,
        seq: 1,
        payload: { location: 'sparta', worship: { poseidon: 1 } },
      }),
    ];
    const result = projectWorship(scenario(), events);
    expect(result.total.zeus ?? 0).toBe(0);
    // sparta (pop 100, all poseidon) / (thebes pop 900 + sparta pop 100) = 100/1000.
    expect(result.total.poseidon).toBeCloseTo(0.1);
  });

  it('total is all-zero with no worship recorded anywhere', () => {
    const result = projectWorship(scenario(), []);
    expect(result.total).toEqual({});
  });
});
