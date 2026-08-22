import type { AgentId } from '@theogony/core';

/** Input to attention selection: one row per candidate agent. */
export interface AttentionAgent {
  id: AgentId;
  alive: boolean;
  /** Ticks since this agent was last selected (Number.POSITIVE_INFINITY if never selected). */
  ticksSinceLastActed: number;
}

/**
 * Deterministic attention rotation (Spec §A3.1): picks `agentsPerTick` alive agents ordered by
 * `(ticksSinceLastActed desc, agentId asc)`. All alive agents act on tick 0, regardless of
 * `agentsPerTick`.
 */
export function selectAttention(
  agents: readonly AttentionAgent[],
  agentsPerTick: number,
  tick: number,
): AgentId[] {
  const alive = agents.filter((a) => a.alive);

  if (tick === 0) {
    return alive.map((a) => a.id).sort();
  }

  const sorted = [...alive].sort((a, b) => {
    if (b.ticksSinceLastActed !== a.ticksSinceLastActed) {
      return b.ticksSinceLastActed - a.ticksSinceLastActed;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return sorted.slice(0, Math.max(0, agentsPerTick)).map((a) => a.id);
}
