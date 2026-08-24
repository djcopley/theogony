import type { Scenario, SimEvent } from '@theogony/core';
import { openRepository } from '@theogony/engine';
import type { Repository } from '@theogony/engine';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeProjections, resetProjectionCache } from '../src/data/projections';
import { useStore } from '../src/data/store';

/**
 * Critical 1 (console side): the server re-stamps stitched pre-fork events with the FORK's own
 * branchId at the API boundary (`packages/server/src/http.ts`'s `stampBranch`, exercised end to
 * end in `packages/server/test/api.test.ts`). This test exercises the CONSOLE half of the fix —
 * that `store.setBranchEvents`/`computeProjections` correctly consume an already-stamped,
 * server-shaped payload: every event (pre-fork and post-fork alike) carrying the fork's own
 * branchId, no duplicates, and projections over it reflecting continuous history. Builds a real
 * fork via `@theogony/engine`'s `Repository` (never a fabricated branch id) and reproduces the
 * server's exact re-stamp transform on the read, matching `stampBranch`.
 */

function scenario(): Scenario {
  return {
    id: 'lineage-test',
    name: 'Lineage Test',
    seed: 'seed',
    agents: [
      {
        name: 'Zeus',
        domain: 'sky',
        faction: 'olympians',
        prompt: 'You are Zeus.',
        tools: [],
        modelTier: 'stub',
        icon: 'z',
        startingPower: 100,
        startingTrust: {},
        startingLocation: 'olympus',
      },
    ],
    locations: {
      olympus: { name: 'Olympus', connections: {}, capacity: null, properties: {}, population: 0 },
    },
    trust: {},
    propheciesInFlight: [],
    maxConcurrentAgents: 1,
    tokenCeiling: null,
    agentsPerTick: 1,
    reflectEveryNTicks: 5,
  };
}

function powerEvent(branchId: string, tick: number, delta: number): SimEvent {
  return {
    runId: 'lineage-test',
    branchId,
    tick,
    seq: 0,
    type: 'power.changed',
    actor: null,
    target: 'zeus',
    location: null,
    visibility: { kind: 'public' },
    payload: { agent: 'zeus', delta, reason: 'test' },
    intervention: false,
  };
}

/** Mirrors `packages/server/src/http.ts`'s `stampBranch` exactly — the server-boundary fix under
 * test. Kept local (not imported): the console has no dependency on `@theogony/server`, and this
 * test's job is to verify the STORE's consumption of an already-stamped payload, not to
 * re-verify the stamping logic itself (that's `api.test.ts`'s job). */
function stampBranch(events: SimEvent[], branch: string): SimEvent[] {
  return events.map((e) => (e.branchId === branch ? e : { ...e, branchId: branch }));
}

describe('fork lineage (console consumption of a server-shaped payload)', () => {
  let repo: Repository;

  beforeEach(() => {
    repo = openRepository(':memory:');
    useStore.getState().reset();
    resetProjectionCache();
  });

  afterEach(() => {
    repo.close();
  });

  it('a forked branch, re-stamped as the server would, replaces its slice with no duplicates ' +
    'and folds to continuous state', () => {
    const runId = 'lineage-test';
    const rootBranch = 'lineage-test-root';
    repo.createRun({
      id: runId,
      createdAtTick: 0,
      scenarioId: runId,
      seed: 'seed',
      configJson: '{}',
      tokenCeiling: null,
    });
    repo.createBranch({ id: rootBranch, runId, parentBranchId: null, forkTick: 0, name: 'root' });

    // Pre-fork history on the root branch: tick 0.
    repo.appendEvents([powerEvent(rootBranch, 0, -10)]);

    // Fork at tick 1; post-fork history lives under the fork's own branch id.
    const fork = repo.createFork(runId, rootBranch, 1, 'alt');
    repo.appendEvents([powerEvent(fork.id, 1, -5)]);

    // What the server's GET /api/runs/:id/events?branch=<fork.id> returns: `readBranch` stitches
    // the parent's tick-0 row in under the ROOT's branch id, then the boundary re-stamps it —
    // exactly `stampBranch` above.
    const raw = repo.readBranch(runId, fork.id, 1);
    expect(raw.some((e) => e.branchId === rootBranch)).toBe(true); // the bug, pre-fix, at this layer
    const serverShaped = stampBranch(raw, fork.id);
    expect(serverShaped.every((e) => e.branchId === fork.id)).toBe(true);

    // Adopt the root branch first (as the console does on initial load)...
    useStore.getState().adoptRun({
      runId,
      branch: rootBranch,
      scenario: scenario(),
      status: {
        tick: 0,
        phase: 'narrated',
        runStatus: 'active',
        agents: [],
        tokens: { perTick: 0, total: 0 },
      },
      events: [powerEvent(rootBranch, 0, -10)],
      branches: [],
    });
    // ...then switch to the fork, loading its full (already server-stamped) log — the exact
    // `loadBranchEvents` flow (`data/boot.ts`).
    useStore.getState().setBranchEvents(fork.id, serverShaped);

    const state = useStore.getState();
    // No duplicate: the root's own tick-0 row is a DIFFERENT branchId, so it's untouched;
    // the fork's slice holds exactly the (re-stamped) stitched events, once each.
    expect(state.events.filter((e) => e.branchId === fork.id)).toHaveLength(2);
    expect(state.events.filter((e) => e.branchId === rootBranch)).toHaveLength(1);

    const proj = computeProjections(scenario(), state.events, fork.id, 1);
    // Continuous: BOTH the pre-fork (-10) and post-fork (-5) deltas landed, starting power 100.
    expect(proj.world.agents.zeus?.power).toBe(85);
  });
});
