import type { Scenario, SimEvent } from '@theogony/core';
import { beforeEach, describe, expect, it } from 'vitest';
import { computeProjections, resetProjectionCache } from '../src/data/projections';

const RUN_ID = 'run_41';
const BRANCH = 'run_41-root';

const scenario: Scenario = {
  id: RUN_ID,
  name: 'Test',
  seed: 'seed',
  agents: [
    {
      name: 'Zeus',
      domain: 'sky',
      faction: 'olympians',
      prompt: 'Zeus',
      tools: [],
      modelTier: 'default',
      icon: '⚡',
      startingPower: 100,
      startingTrust: {},
      startingLocation: 'olympus',
    },
    {
      name: 'Poseidon',
      domain: 'sea',
      faction: 'olympians',
      prompt: 'Poseidon',
      tools: [],
      modelTier: 'default',
      icon: '🔱',
      startingPower: 90,
      startingTrust: {},
      startingLocation: 'olympus',
    },
  ],
  locations: {},
  trust: {},
  propheciesInFlight: [],
  maxConcurrentAgents: 8,
  tokenCeiling: null,
  agentsPerTick: 3,
  reflectEveryNTicks: 5,
};

function makeEvent(overrides: Partial<SimEvent> & { tick: number; seq: number }): SimEvent {
  return {
    runId: RUN_ID,
    branchId: BRANCH,
    type: 'test.event',
    actor: null,
    target: null,
    location: null,
    visibility: { kind: 'public' },
    payload: {},
    intervention: false,
    ...overrides,
  };
}

beforeEach(() => {
  resetProjectionCache();
});

describe('computeProjections memoization', () => {
  it('reuses the cached result for the same events array/tick/branch', () => {
    const events = [makeEvent({ tick: 0, seq: 0, type: 'agent.moved' })];
    const first = computeProjections(scenario, events, BRANCH, 0);
    const second = computeProjections(scenario, events, BRANCH, 0);
    expect(second).toBe(first);
  });

  it('recomputes when the tick changes', () => {
    const events = [makeEvent({ tick: 0, seq: 0 })];
    const first = computeProjections(scenario, events, BRANCH, 0);
    const second = computeProjections(scenario, events, BRANCH, 1);
    expect(second).not.toBe(first);
  });

  it('regression: recomputes when a same-length events array is a different reference', () => {
    // Simulates the store's `setBranchEvents` replacing a branch's events wholesale — e.g. a
    // branch switch that re-fetches the same-length event log with different content. A memo
    // key of `events.length` alone would incorrectly serve the stale cached result here.
    const eventsA = [
      makeEvent({
        tick: 0,
        seq: 0,
        actor: 'zeus',
        type: 'agent.moved',
        payload: { from: 'olympus', to: 'thebes' },
      }),
    ];
    const eventsB = [
      makeEvent({
        tick: 0,
        seq: 0,
        actor: 'zeus',
        type: 'agent.moved',
        payload: { from: 'olympus', to: 'aegean' },
      }),
    ];
    expect(eventsA.length).toBe(eventsB.length);

    const first = computeProjections(scenario, eventsA, BRANCH, 0);
    expect(first.world.agents.zeus?.location).toBe('thebes');

    const second = computeProjections(scenario, eventsB, BRANCH, 0);
    expect(second).not.toBe(first);
    expect(second.world.agents.zeus?.location).toBe('aegean');
  });
});
