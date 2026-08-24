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

/* Navigation contract for the combined agents view and the record drawer. These are the actions
   App's esc handler and every event link in the console go through, so their exact effect on
   `selection.level` and the `detail` stack is the thing worth pinning. */
describe('agents navigation', () => {
  it('drills into an agent at a tab and closes the drawer it was opened from', () => {
    useStore.setState({ detail: ['event:ev_1_0'] });
    useStore.getState().openAgent('zeus', 'reasoning');
    const state = useStore.getState();
    expect(state.selection).toMatchObject({
      view: 'agents',
      level: 'detail',
      agent: 'zeus',
      tab: 'reasoning',
    });
    expect(state.detail).toEqual([]);
  });

  it('keeps the current tab when none is named', () => {
    useStore.getState().setSelection({ tab: 'trust' });
    useStore.getState().openAgent('hera');
    expect(useStore.getState().selection.tab).toBe('trust');
  });

  it('returns to the table without losing which agent was open', () => {
    useStore.getState().openAgent('zeus');
    useStore.getState().backToAgentList();
    const state = useStore.getState();
    expect(state.selection.level).toBe('list');
    expect(state.selection.agent).toBe('zeus');
  });
});

describe('record stack', () => {
  it('pushes, pops and closes', () => {
    useStore.getState().openRecord('event:ev_1_0');
    useStore.getState().openRecord('oath:oath_1');
    expect(useStore.getState().detail).toEqual(['event:ev_1_0', 'oath:oath_1']);

    useStore.getState().popRecord();
    expect(useStore.getState().detail).toEqual(['event:ev_1_0']);

    useStore.getState().closeRecords();
    expect(useStore.getState().detail).toEqual([]);
  });

  it('opening an event lands in the log, at that row, with the filter cleared', () => {
    useStore.getState().setLogFilter('interference');
    useStore.getState().setSelection({ view: 'myth' });
    useStore.getState().openEventInLog('event:ev_418_3');
    const state = useStore.getState();
    expect(state.selection.view).toBe('log');
    expect(state.logSelection).toBe('event:ev_418_3');
    expect(state.logFilter).toBe('all');
    expect(state.detail).toEqual(['event:ev_418_3']);
  });

  it('closing clears the log selection too, so no row is left highlighted', () => {
    useStore.getState().openEventInLog('event:ev_418_3');
    useStore.getState().closeRecords();
    expect(useStore.getState().logSelection).toBeNull();
  });

  it('reset returns the stack, filter and sort to their defaults', () => {
    useStore.getState().openEventInLog('event:ev_418_3');
    useStore.getState().setAgentSort('divergence');
    useStore.getState().reset();
    const state = useStore.getState();
    expect(state.detail).toEqual([]);
    expect(state.logSelection).toBeNull();
    expect(state.logFilter).toBe('all');
    expect(state.agentSort).toBe('power');
    expect(state.selection.level).toBe('list');
  });
});
