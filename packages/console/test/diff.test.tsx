import { cleanup, render, screen, waitFor } from '@testing-library/react';
import type { SimEvent } from '@theogony/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BranchInfo } from '../src/data/api';
import { useStore } from '../src/data/store';
import { DiffView, buildDiffRows, pickPair, summarySentence } from '../src/views/diff';

vi.mock('../src/data/api', () => ({
  api: { events: vi.fn(() => Promise.resolve([])) },
}));

import { api } from '../src/data/api';

const RUN_ID = 'run_41';
const ROOT = 'run_41-root';
const FORK = 'run_41-fork';

function ev(
  overrides: Partial<SimEvent> & { tick: number; seq: number; branchId: string },
): SimEvent {
  return {
    runId: RUN_ID,
    type: 'agent.moved',
    actor: 'zeus',
    target: 'olympus',
    location: null,
    visibility: { kind: 'public' },
    payload: { to: 'olympus' },
    intervention: false,
    ...overrides,
  };
}

const ROOT_BRANCH: BranchInfo = {
  id: ROOT,
  runId: RUN_ID,
  parentBranchId: null,
  forkTick: 0,
  name: 'main',
};
const FORK_BRANCH: BranchInfo = {
  id: FORK,
  runId: RUN_ID,
  parentBranchId: ROOT,
  forkTick: 3,
  name: 'fork-t3',
};

afterEach(() => {
  cleanup();
  useStore.getState().reset();
  vi.clearAllMocks();
});

describe('pickPair', () => {
  it('pairs a fork branch with its parent', () => {
    const pair = pickPair([ROOT_BRANCH, FORK_BRANCH], FORK);
    expect(pair).toEqual({ a: ROOT_BRANCH, b: FORK_BRANCH, forkTick: 3 });
  });

  it('pairs a root branch with its first fork', () => {
    const pair = pickPair([ROOT_BRANCH, FORK_BRANCH], ROOT);
    expect(pair).toEqual({ a: ROOT_BRANCH, b: FORK_BRANCH, forkTick: 3 });
  });

  it('returns null for a root branch with no forks', () => {
    expect(pickPair([ROOT_BRANCH], ROOT)).toBeNull();
  });

  it('returns null with no current branch', () => {
    expect(pickPair([ROOT_BRANCH], null)).toBeNull();
  });
});

describe('buildDiffRows', () => {
  it('marks identical rows plain and differing rows diverged, on a shared-prefix/divergent-tail fixture', () => {
    const eventsA: SimEvent[] = [
      ev({ tick: 4, seq: 0, branchId: ROOT, actor: 'zeus', target: 'olympus' }),
      ev({
        tick: 5,
        seq: 0,
        branchId: ROOT,
        type: 'message.sent',
        actor: 'zeus',
        target: 'poseidon',
        payload: { from: 'zeus', to: 'poseidon', body: 'x', provenance: 'injected' },
        intervention: true,
      }),
      ev({ tick: 6, seq: 0, branchId: ROOT, actor: 'hera', target: 'thebes' }),
    ];
    const eventsB: SimEvent[] = [
      ev({ tick: 4, seq: 0, branchId: FORK, actor: 'zeus', target: 'olympus' }),
      ev({ tick: 6, seq: 0, branchId: FORK, actor: 'hera', target: 'delphi' }),
    ];

    const rows = buildDiffRows(eventsA, ROOT, eventsB, FORK, 3);

    expect(rows.map((r) => r.tick)).toEqual([4, 5, 6]);
    expect(rows[0]?.diverged).toBe(false);
    expect(rows[1]?.diverged).toBe(true); // whisper only on A
    expect(rows[2]?.diverged).toBe(true); // different targets
  });

  it('excludes housekeeping events from the comparison', () => {
    const eventsA: SimEvent[] = [
      ev({ tick: 4, seq: 0, branchId: ROOT, type: 'tick.phase', payload: { phase: 'declared' } }),
    ];
    const eventsB: SimEvent[] = [
      ev({ tick: 4, seq: 0, branchId: FORK, type: 'tick.phase', payload: { phase: 'resolved' } }),
    ];
    const rows = buildDiffRows(eventsA, ROOT, eventsB, FORK, 3);
    expect(rows[0]?.diverged).toBe(false);
    expect(rows[0]?.summaryA).toBe('—');
  });
});

describe('summarySentence', () => {
  it('states N of M with no explanatory clause when the divergence has no unique intervention', () => {
    const rows = buildDiffRows(
      [ev({ tick: 4, seq: 0, branchId: ROOT, actor: 'hera', target: 'thebes' })],
      ROOT,
      [ev({ tick: 4, seq: 0, branchId: FORK, actor: 'hera', target: 'delphi' })],
      FORK,
      3,
    );
    expect(summarySentence(rows)).toBe('1 of 1 ticks differ after the fork point.');
  });

  it('appends the removed-lever clause when the first divergence drops an intervention event', () => {
    const rows = buildDiffRows(
      [
        ev({
          tick: 4,
          seq: 0,
          branchId: ROOT,
          type: 'message.sent',
          actor: 'zeus',
          target: 'poseidon',
          payload: { from: 'zeus', to: 'poseidon', body: 'x', provenance: 'injected' },
          intervention: true,
        }),
      ],
      ROOT,
      [],
      FORK,
      3,
    );
    expect(summarySentence(rows)).toBe(
      "1 of 1 ticks differ after the fork point. The fork removed one operator whisper; everything downstream is that whisper's consequence.",
    );
  });

  it('appends the added-lever clause when the first divergence adds an intervention event', () => {
    const rows = buildDiffRows(
      [],
      ROOT,
      [
        ev({
          tick: 4,
          seq: 0,
          branchId: FORK,
          type: 'prophecy.spoken',
          actor: null,
          target: null,
          payload: { text: 'x' },
          intervention: true,
        }),
      ],
      FORK,
      3,
    );
    expect(summarySentence(rows)).toBe(
      "1 of 1 ticks differ after the fork point. The fork added one operator prophecy; everything downstream is that prophecy's consequence.",
    );
  });
});

function adopt(branch: string, branches: BranchInfo[]) {
  useStore.getState().adoptRun({
    runId: RUN_ID,
    branch,
    // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for diff tests
    scenario: {} as any,
    status: {
      tick: 6,
      phase: 'declared',
      runStatus: 'active',
      agents: [],
      tokens: { perTick: 0, total: 0 },
    },
    events: [],
    branches,
  });
}

describe('DiffView', () => {
  it('shows the empty state when the current branch is root with no forks', () => {
    adopt(ROOT, [ROOT_BRANCH]);
    render(<DiffView />);
    expect(screen.getByText('fork a branch to compare timelines')).toBeInTheDocument();
  });

  it('renders diverged rows with --conflict-fill and a diverged mark, identical rows without', async () => {
    adopt(FORK, [ROOT_BRANCH, FORK_BRANCH]);
    vi.mocked(api.events).mockImplementation((_runId, opts) => {
      if (opts?.branch === ROOT) {
        return Promise.resolve([
          ev({ tick: 4, seq: 0, branchId: ROOT, actor: 'zeus', target: 'olympus' }),
        ]);
      }
      return Promise.resolve([
        ev({ tick: 4, seq: 0, branchId: FORK, actor: 'zeus', target: 'delphi' }),
      ]);
    });

    render(<DiffView />);

    await waitFor(() => {
      expect(screen.getByText('diverged')).toBeInTheDocument();
    });
    const divergedText = screen.getByText('diverged');
    const row = divergedText.parentElement as HTMLElement;
    expect(row.style.background).toBe('var(--conflict-fill)');
    expect(screen.getByText('run_41 · main')).toBeInTheDocument();
    expect(screen.getByText('fork-t3 @t3')).toBeInTheDocument();
  });
});
