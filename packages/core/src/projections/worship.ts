import type { Scenario } from '../config.js';
import type { SimEvent } from '../events.js';
import type { AgentId, LocationId } from '../ids.js';
import type { WorldState } from '../state.js';
import { projectWorld } from './world.js';

export interface WorshipProjection {
  /** Each region's worship share by god, straight from `WorldState.locations[*].worship` (the
   * `mortal.worship` fold already maintains this as the ground truth — see `foldWorld`). */
  byRegion: Record<LocationId, Record<AgentId, number>>;
  /** Each god's population-weighted share of ALL worship across every mortal region (population
   * > 0), normalized so the totals across all gods sum to 1 (or all 0 if no populated region has
   * recorded any worship yet). Preferred over an unweighted sum of per-region shares: a
   * 100%-share hamlet of 10 mortals and a 40%-share metropolis of a million are not equally
   * significant to a god's standing, and an unweighted sum wouldn't even stay bounded (it could
   * exceed 1 once a god holds a share in more than one region). The roster's "worship share"
   * column reads this `total` directly as a percentage of humanity's devotion.
   */
  total: Record<AgentId, number>;
}

/** Derives `WorshipProjection` from an already-projected `WorldState` — the shared tail of both
 * `projectWorship` (fold-from-scratch) and the snapshot-accelerated path in
 * `engine/projections/registry.ts` (which resumes `WorldState` from a snapshot and folds only
 * the events after it, then calls this instead of re-deriving worship its own way). */
export function worshipFromWorld(world: WorldState): WorshipProjection {
  const byRegion: Record<LocationId, Record<AgentId, number>> = {};
  const weighted: Record<AgentId, number> = {};
  let totalPopulation = 0;

  for (const locId of Object.keys(world.locations).sort()) {
    const loc = world.locations[locId];
    if (!loc) continue;
    byRegion[locId] = { ...loc.worship };
    if (loc.population <= 0) continue;
    totalPopulation += loc.population;
    for (const god of Object.keys(loc.worship).sort()) {
      const share = loc.worship[god] ?? 0;
      weighted[god] = (weighted[god] ?? 0) + share * loc.population;
    }
  }

  const total: Record<AgentId, number> = {};
  for (const god of Object.keys(weighted).sort()) {
    total[god] = totalPopulation > 0 ? (weighted[god] ?? 0) / totalPopulation : 0;
  }

  return { byRegion, total };
}

/** Pure fold over the full event list (Spec §A9): folds `mortal.worship` events into the world
 * projection, then reads worship shares off it. */
export function projectWorship(scenario: Scenario, events: SimEvent[]): WorshipProjection {
  return worshipFromWorld(projectWorld(scenario, events));
}
