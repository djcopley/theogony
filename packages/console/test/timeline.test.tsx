import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SimEvent } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Timeline } from '../src/chrome/timeline';
import type { BranchInfo, RunStatus } from '../src/data/api';
import { useStore } from '../src/data/store';

vi.mock('../src/data/api', () => ({
  api: {
    useBranch: vi.fn(() => Promise.resolve({})),
    events: vi.fn(() => Promise.resolve([])),
    fork: vi.fn(() => Promise.resolve({ branchId: 'run_41-fork' })),
    branches: vi.fn(() => Promise.resolve([])),
  },
}));

import { api } from '../src/data/api';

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
    tick: 8,
    phase: 'declared',
    runStatus: 'active',
    agents: [],
    tokens: { perTick: 0, total: 0 },
    ...overrides,
  };
}

const ROOT_BRANCH: BranchInfo = {
  id: BRANCH,
  runId: RUN_ID,
  parentBranchId: null,
  forkTick: 0,
  name: 'main',
};

function adopt(events: SimEvent[], branches: BranchInfo[] = [ROOT_BRANCH]) {
  useStore.getState().adoptRun({
    runId: RUN_ID,
    branch: BRANCH,
    // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for timeline tests
    scenario: {} as any,
    status: status({ tick: 8 }),
    events,
    branches,
  });
}

afterEach(() => {
  cleanup();
  useStore.getState().reset();
  vi.clearAllMocks();
});

describe('Timeline density buckets', () => {
  it('excludes tick.phase/agent.selected housekeeping from bar heights', () => {
    adopt([
      makeEvent({ tick: 4, seq: 0, type: 'tick.phase', payload: { phase: 'declared' } }),
      makeEvent({ tick: 4, seq: 1, type: 'agent.selected' }),
      makeEvent({ tick: 4, seq: 2, type: 'agent.moved' }),
    ]);
    render(<Timeline />);
    const bar = screen.getByTitle('t4 · 1 event');
    expect(bar).toBeInTheDocument();
  });

  it('does not render bars for ticks past liveTick', () => {
    adopt([makeEvent({ tick: 8, seq: 0, type: 'agent.moved' })]);
    render(<Timeline />);
    expect(screen.queryByTitle(/^t9 ·/)).toBeNull();
  });

  it('mutes the ticks after the playhead and keeps them scrubbable', () => {
    adopt([
      makeEvent({ tick: 4, seq: 0, type: 'agent.moved' }),
      makeEvent({ tick: 6, seq: 0, type: 'agent.moved' }),
      makeEvent({ tick: 8, seq: 0, type: 'agent.moved' }),
    ]);
    render(<Timeline />);
    fireEvent.click(screen.getByTitle('t4 · 1 event'));

    const dimmed = screen.getByTitle('t6 · 1 event');
    expect(dimmed.style.background).toBe('var(--n-3)');
    // Muted, not shrunk: the run's density shape must not change as the playhead moves.
    expect(dimmed.style.height).toBe(screen.getByTitle('t4 · 1 event').style.height);

    fireEvent.click(dimmed);
    expect(useStore.getState().tick).toBe(6);
  });
});

describe('Timeline color escalation', () => {
  function densityEvents(tick: number, count: number): SimEvent[] {
    return Array.from({ length: count }, (_, i) =>
      makeEvent({ tick, seq: i, type: 'agent.moved' }),
    );
  }

  /* The bands are relative to the run's own quietest/busiest tick, not to absolute event
     counts — a live run's ticks all carry roughly the same load, so absolute thresholds would
     paint every bar `--conflict` and say nothing. */

  it('draws a run whose ticks all carry the same load flat and neutral', () => {
    adopt(Array.from({ length: 9 }, (_, t) => densityEvents(t, 9)).flat());
    render(<Timeline />);
    for (const t of [0, 1, 2, 3]) {
      expect(screen.getByTitle(`t${t} · 9 events`).style.background).toBe('var(--n-5)');
    }
  });

  it('reads an empty tick as a stub, not as the floor other ticks escalate against', () => {
    adopt([...Array.from({ length: 8 }, (_, t) => densityEvents(t + 1, 9)).flat()]);
    render(<Timeline />);
    expect(screen.getByTitle('t0 · 0 events').style.background).toBe('var(--n-5)');
    expect(screen.getByTitle('t1 · 9 events').style.background).toBe('var(--n-5)');
  });

  it('uses --n-5 for the quietest ticks of a spread run', () => {
    adopt([...densityEvents(1, 1), ...densityEvents(2, 5), ...densityEvents(3, 9)]);
    render(<Timeline />);
    expect(screen.getByTitle('t1 · 1 event').style.background).toBe('var(--n-5)');
  });

  it('uses --n-6 past the mid band', () => {
    adopt([...densityEvents(1, 1), ...densityEvents(2, 5), ...densityEvents(3, 9)]);
    render(<Timeline />);
    expect(screen.getByTitle('t2 · 5 events').style.background).toBe('var(--n-6)');
  });

  it('uses --conflict for the busiest ticks of a spread run', () => {
    adopt([...densityEvents(1, 1), ...densityEvents(2, 5), ...densityEvents(4, 9)]);
    render(<Timeline />);
    expect(screen.getByTitle('t4 · 9 events').style.background).toBe('var(--conflict)');
  });

  it('the selected tick always renders --f-olympus-hi regardless of density', () => {
    adopt(densityEvents(8, 7));
    render(<Timeline />);
    const bar = screen.getByTitle('t8 · 7 events');
    expect(bar.style.background).toBe('var(--f-olympus-hi)');
  });
});

describe('Timeline scrubbing', () => {
  it('clicking a bar sets the selected tick and stops following', () => {
    adopt([makeEvent({ tick: 8, seq: 0, type: 'agent.moved' })]);
    render(<Timeline />);
    expect(useStore.getState().tick).toBe(8);
    expect(useStore.getState().following).toBe(true);

    fireEvent.click(screen.getByTitle('t3 · 0 events'));

    expect(useStore.getState().tick).toBe(3);
    expect(useStore.getState().following).toBe(false);
  });

  it('arrow keys on the bar strip move the selected tick', () => {
    adopt([makeEvent({ tick: 8, seq: 0, type: 'agent.moved' })]);
    render(<Timeline />);
    const slider = screen.getByRole('slider');

    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(useStore.getState().tick).toBe(7);

    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(useStore.getState().tick).toBe(8);
  });
});

describe('Timeline branch pills', () => {
  const FORK: BranchInfo = {
    id: 'run_41-fork',
    runId: RUN_ID,
    parentBranchId: BRANCH,
    forkTick: 3,
    name: 'fork-t3',
  };

  it('labels the root branch "{runId} · main" and forks "{name} @t{forkTick}"', () => {
    adopt([], [ROOT_BRANCH, FORK]);
    render(<Timeline />);
    expect(screen.getByText('run_41 · main')).toBeInTheDocument();
    expect(screen.getByText('fork-t3 @t3')).toBeInTheDocument();
  });

  it('clicking a pill switches the store branch and loads its events', async () => {
    adopt([], [ROOT_BRANCH, FORK]);
    vi.mocked(api.events).mockResolvedValueOnce([
      makeEvent({ tick: 3, seq: 0, branchId: FORK.id, type: 'agent.moved' }),
    ]);
    render(<Timeline />);

    fireEvent.click(screen.getByText('fork-t3 @t3'));

    await vi.waitFor(() => {
      expect(useStore.getState().branch).toBe(FORK.id);
    });
    expect(api.useBranch).toHaveBeenCalledWith(RUN_ID, FORK.id);
    expect(api.events).toHaveBeenCalledWith(RUN_ID, { branch: FORK.id });
  });
});

describe('Timeline fork from here', () => {
  it('forks at the selected tick, refreshes branches, switches branch, and routes to diff', async () => {
    const FORK: BranchInfo = {
      id: 'run_41-fork',
      runId: RUN_ID,
      parentBranchId: BRANCH,
      forkTick: 8,
      name: 'fork-t8',
    };
    adopt([], [ROOT_BRANCH]);
    vi.mocked(api.branches).mockResolvedValueOnce([ROOT_BRANCH, FORK]);
    vi.mocked(api.events).mockResolvedValueOnce([]);

    render(<Timeline />);
    expect(useStore.getState().selection.view).toBe('map');

    fireEvent.click(screen.getByText('fork from here'));

    await vi.waitFor(() => {
      expect(useStore.getState().selection.view).toBe('diff');
    });

    expect(api.fork).toHaveBeenCalledWith(RUN_ID, 8, 'fork-t8');
    expect(api.branches).toHaveBeenCalledWith(RUN_ID);
    expect(useStore.getState().branch).toBe(FORK.id);
    expect(useStore.getState().branches).toEqual([ROOT_BRANCH, FORK]);
  });
});
