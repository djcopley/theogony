import type { AgentId, WorldState } from '@theogony/core';

/** The one canonical agent order the agents view uses everywhere — the switcher column, the
 * prev/next stepper, and so the order a keyboard walk through the pantheon follows. Sorted by id
 * rather than by the table's current sort so stepping "next" never reshuffles under the operator
 * when a worship delta lands. */
export function agentOrder(world: WorldState): AgentId[] {
  return Object.keys(world.agents).sort();
}
