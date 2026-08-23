import type { Scenario, SimEvent } from '@theogony/core';
import {
  projectBeliefs,
  projectDivergence,
  projectTrust,
  projectWorld,
  projectWorship,
} from '@theogony/core';

/* Memoized wrappers over `@theogony/core`'s pure folds, evaluated at the console's *selected*
   tick (which may trail the live tick while the operator is scrubbing). Folding is `events
   .filter(tick <= selected)` per the design's "everything derives at the selected tick" rule
   (see store.ts). Memoized by (events.length, selected tick, branch) — a coarse but correct
   cache key: the store only ever appends to `events` for a branch (never mutates in place), so
   `events.length` alone is enough to detect "these are the same events array, further along". */

interface CacheEntry {
  eventsLength: number;
  tick: number;
  branch: string;
  world: ReturnType<typeof projectWorld>;
  beliefs: ReturnType<typeof projectBeliefs>;
  trust: ReturnType<typeof projectTrust>;
  worship: ReturnType<typeof projectWorship>;
  divergence: ReturnType<typeof projectDivergence>;
}

let cache: CacheEntry | null = null;

function eventsAtTick(events: SimEvent[], tick: number): SimEvent[] {
  return events.filter((e) => e.tick <= tick);
}

export interface Projections {
  world: ReturnType<typeof projectWorld>;
  beliefs: ReturnType<typeof projectBeliefs>;
  trust: ReturnType<typeof projectTrust>;
  worship: ReturnType<typeof projectWorship>;
  divergence: ReturnType<typeof projectDivergence>;
}

/** Computes (and caches) all five projections at `tick` for `branch`. Only events on `branch`
 * are folded — callers should already have filtered `events` to the active branch, but this
 * filters defensively too since the store keeps one flat `events` array. */
export function computeProjections(
  scenario: Scenario,
  events: SimEvent[],
  branch: string,
  tick: number,
): Projections {
  if (
    cache &&
    cache.eventsLength === events.length &&
    cache.tick === tick &&
    cache.branch === branch
  ) {
    return cache;
  }

  const branchEvents = eventsAtTick(
    events.filter((e) => e.branchId === branch),
    tick,
  );

  const entry: CacheEntry = {
    eventsLength: events.length,
    tick,
    branch,
    world: projectWorld(scenario, branchEvents),
    beliefs: projectBeliefs(branchEvents),
    trust: projectTrust(scenario, branchEvents),
    worship: projectWorship(scenario, branchEvents),
    divergence: projectDivergence(scenario, branchEvents),
  };
  cache = entry;
  return entry;
}

/** Clears the memo cache — tests only, so each test starts cold. */
export function resetProjectionCache(): void {
  cache = null;
}
