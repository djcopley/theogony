import type { Scenario } from '../config.js';
import type { SimEvent } from '../events.js';
import type { AgentId } from '../ids.js';
import { falseBeliefCount, projectBeliefs } from './beliefs.js';
import { projectWorld } from './world.js';

export interface DivergenceProjection {
  perAgent: Record<AgentId, number>;
  total: number;
}

/**
 * The console's alarm (Spec §B3.1/3.3): how far each agent's beliefs have drifted from ground
 * truth. `perAgent[agent]` is `falseBeliefCount` (Task 8) counted against the world projected
 * from the exact same `events` this belief set was folded from — beliefs and the ground truth
 * they're checked against can never disagree about which events happened, only about what an
 * agent believed vs. what actually occurred. `total` is the sum across every agent with any
 * beliefs at all.
 *
 * Deliberately non-snapshottable (no `fold`/`init` in `engine/projections/registry.ts`'s
 * `ProjectionDef`): `falseBeliefCount` depends on the FINAL ground truth (a stale belief only
 * becomes false once the world later contradicts it), so a partial fold from a mid-run snapshot
 * would either need to re-derive full ground truth anyway (no savings) or risk mis-scoring a
 * belief that was true when planted, false only in light of events the snapshot's window
 * excluded. Always folds from scratch — acceptable per the brief, since `projectBeliefs` and
 * `projectWorld` are themselves cheap pure folds.
 */
export function projectDivergence(scenario: Scenario, events: SimEvent[]): DivergenceProjection {
  const beliefs = projectBeliefs(events);
  const truth = projectWorld(scenario, events);

  const perAgent: Record<AgentId, number> = {};
  let total = 0;
  for (const agent of Object.keys(beliefs).sort()) {
    const count = falseBeliefCount(agent, beliefs, truth);
    perAgent[agent] = count;
    total += count;
  }

  return { perAgent, total };
}
