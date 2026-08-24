import type { SimEvent } from '@theogony/core';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RunStatus } from '../src/data/api';
import { useStore } from '../src/data/store';

const RUN_ID = 'run_41';
const BRANCH = 'run_41-root';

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

function status(overrides: Partial<RunStatus> = {}): RunStatus {
  return {
    tick: 0,
    phase: 'declared',
    runStatus: 'active',
    agents: [],
    tokens: { perTick: 0, total: 0 },
    ...overrides,
  };
}

beforeEach(() => {
  useStore.getState().reset();
});

describe('adoptRun', () => {
  it('seeds runId/branch/events and follows the live tick', () => {
    const events = [makeEvent({ tick: 0, seq: 0, type: 'agent.moved' })];
    useStore.getState().adoptRun({
      runId: RUN_ID,
      branch: BRANCH,
      // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for store tests
      scenario: {} as any,
      status: status({ tick: 0 }),
      events,
      branches: [],
    });
    const state = useStore.getState();
    expect(state.runId).toBe(RUN_ID);
    expect(state.branch).toBe(BRANCH);
    expect(state.tick).toBe(0);
    expect(state.liveTick).toBe(0);
    expect(state.events).toEqual(events);
  });
});

describe('applyEvents (folding a WS batch)', () => {
  beforeEach(() => {
    useStore.getState().adoptRun({
      runId: RUN_ID,
      branch: BRANCH,
      // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for store tests
      scenario: {} as any,
      status: status({ tick: 0 }),
      events: [],
      branches: [],
    });
  });

  it('appends events and advances liveTick while following', () => {
    useStore
      .getState()
      .applyEvents([
        makeEvent({ tick: 1, seq: 0, type: 'action.declared' }),
        makeEvent({ tick: 1, seq: 1, type: 'action.resolved' }),
      ]);
    const state = useStore.getState();
    expect(state.events).toHaveLength(2);
    expect(state.liveTick).toBe(1);
    // selected tick follows live since the operator hasn't scrubbed
    expect(state.tick).toBe(1);
  });

  it('does not advance the selected tick once the operator has scrubbed backward', () => {
    useStore.getState().applyEvents([makeEvent({ tick: 5, seq: 0 })]);
    useStore.getState().scrubTo(2);
    expect(useStore.getState().tick).toBe(2);
    expect(useStore.getState().following).toBe(false);

    useStore.getState().applyEvents([makeEvent({ tick: 6, seq: 0 })]);
    const state = useStore.getState();
    expect(state.liveTick).toBe(6);
    expect(state.tick).toBe(2); // unchanged — still scrubbed back
  });
});

describe('scrubbing and returnToLive', () => {
  beforeEach(() => {
    useStore.getState().adoptRun({
      runId: RUN_ID,
      branch: BRANCH,
      // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for store tests
      scenario: {} as any,
      status: status({ tick: 10 }),
      events: [],
      branches: [],
    });
  });

  it('clamps scrubTo within [0, liveTick]', () => {
    useStore.getState().scrubTo(-5);
    expect(useStore.getState().tick).toBe(0);
    useStore.getState().scrubTo(999);
    expect(useStore.getState().tick).toBe(10);
  });

  it('scrubbing below liveTick stops following; returnToLive resumes it', () => {
    useStore.getState().scrubTo(3);
    expect(useStore.getState().following).toBe(false);
    expect(useStore.getState().tick).toBe(3);

    useStore.getState().returnToLive();
    expect(useStore.getState().following).toBe(true);
    expect(useStore.getState().tick).toBe(10);
  });

  it('scrubbing exactly to the live tick re-enables following', () => {
    useStore.getState().scrubTo(5);
    expect(useStore.getState().following).toBe(false);
    useStore.getState().scrubTo(10);
    expect(useStore.getState().following).toBe(true);
  });
});

describe('equilibrium detection', () => {
  beforeEach(() => {
    useStore.getState().adoptRun({
      runId: RUN_ID,
      branch: BRANCH,
      // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for store tests
      scenario: {} as any,
      status: status({ tick: 0 }),
      events: [],
      branches: [],
    });
  });

  it('is false before liveTick reaches the 40-tick window', () => {
    useStore.getState().applyEvents([makeEvent({ tick: 39, seq: 0, type: 'test.noise' })]);
    expect(useStore.getState().equilibrium).toBe(false);
  });

  it('is true once 40 quiet ticks have passed with no contested event types', () => {
    const events: SimEvent[] = [];
    for (let t = 1; t <= 40; t++) {
      events.push(makeEvent({ tick: t, seq: 0, type: 'action.declared' }));
    }
    useStore.getState().applyEvents(events);
    expect(useStore.getState().liveTick).toBe(40);
    expect(useStore.getState().equilibrium).toBe(true);
  });

  it('is false if a contested event type occurred within the last 40 ticks', () => {
    const events: SimEvent[] = [];
    for (let t = 1; t <= 40; t++) {
      events.push(makeEvent({ tick: t, seq: 0, type: 'action.declared' }));
    }
    events.push(makeEvent({ tick: 35, seq: 1, type: 'power.changed' }));
    useStore.getState().applyEvents(events);
    expect(useStore.getState().equilibrium).toBe(false);
  });

  it('recognises all four contested event types', () => {
    for (const type of ['power.changed', 'mortal.worship', 'belief.set', 'agent.moved']) {
      useStore.getState().reset();
      useStore.getState().adoptRun({
        runId: RUN_ID,
        branch: BRANCH,
        // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for store tests
        scenario: {} as any,
        status: status({ tick: 0 }),
        events: [],
        branches: [],
      });
      const events: SimEvent[] = [];
      for (let t = 1; t <= 40; t++) {
        events.push(makeEvent({ tick: t, seq: 0, type: 'action.declared' }));
      }
      events.push(makeEvent({ tick: 40, seq: 1, type }));
      useStore.getState().applyEvents(events);
      expect(useStore.getState().equilibrium).toBe(false);
    }
  });

  it('Important 8: a populated-but-static scenario reaches equilibrium — mortal.worship at ' +
    'tick 0 (initial drift) does not keep re-firing every tick forever, so 40 subsequent ' +
    'quiet ticks are enough', () => {
    const events: SimEvent[] = [
      // Tick 0: the engine's fixed post-fix behavior — worship drifts once (a real change from
      // the scenario's empty initial share) and is emitted...
      makeEvent({ tick: 0, seq: 0, type: 'mortal.worship' }),
    ];
    // ...but every tick after that, the location is at steady state (no new attention shifting
    // the mix), so the engine withholds the no-op event entirely (Important 8's fix) — the log
    // carries nothing contested for 40 ticks straight, same as any other quiet run.
    for (let t = 1; t <= 40; t++) {
      events.push(makeEvent({ tick: t, seq: 0, type: 'action.declared' }));
    }
    useStore.getState().applyEvents(events);
    expect(useStore.getState().liveTick).toBe(40);
    expect(useStore.getState().equilibrium).toBe(true);
  });
});

describe('setBranchEvents', () => {
  it('replaces only the given branch’s events', () => {
    useStore.getState().adoptRun({
      runId: RUN_ID,
      branch: BRANCH,
      // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for store tests
      scenario: {} as any,
      status: status({ tick: 0 }),
      events: [makeEvent({ tick: 0, seq: 0, branchId: 'other-branch' })],
      branches: [],
    });
    useStore.getState().setBranchEvents(BRANCH, [makeEvent({ tick: 0, seq: 0, branchId: BRANCH })]);
    const state = useStore.getState();
    expect(state.events).toHaveLength(2);
    expect(state.events.some((e) => e.branchId === 'other-branch')).toBe(true);
    expect(state.events.filter((e) => e.branchId === BRANCH)).toHaveLength(1);
  });
});
