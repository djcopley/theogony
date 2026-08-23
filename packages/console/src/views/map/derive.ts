import type { AgentId, WorldState } from '@theogony/core';
import type { Faction } from '../../ds';

/* Shared derivations the plate (`LocationNode` border hue) and the side panel (`places` list
   glyph tint) must agree on — Task 18 fix round 1: they previously derived a location's
   "dominant faction" two different ways (plate: first living occupant; side panel: top-worship
   god), so the node border and the places-list glyph could disagree for the same location/tick.
   Both now call `locationFaction` here instead. */

/** Highest-share god in `shares` (ties broken alphabetically by id), or `[null, 0]` if `shares`
 * is missing or empty. Returned alongside its share so callers needing the number (StatDelta
 * displays) don't have to look it up a second time. */
export function topWorshipGod(
  shares: Record<AgentId, number> | undefined,
): [AgentId | null, number] {
  if (!shares) {
    return [null, 0];
  }
  const keys = Object.keys(shares).sort();
  if (keys.length === 0) {
    return [null, 0];
  }
  let best = keys[0] as AgentId;
  let bestShare = shares[best] ?? 0;
  for (const god of keys) {
    const share = shares[god] ?? 0;
    if (share > bestShare) {
      bestShare = share;
      best = god;
    }
  }
  return [best, Math.max(0, bestShare)];
}

function highestPowerOccupant(locationId: string, world: WorldState): AgentId | null {
  let best: AgentId | null = null;
  let bestPower = -1;
  for (const id of Object.keys(world.agents).sort()) {
    const agent = world.agents[id];
    if (!agent || !agent.alive || agent.location !== locationId) {
      continue;
    }
    if (agent.power > bestPower) {
      bestPower = agent.power;
      best = id;
    }
  }
  return best;
}

/** One location's faction hue, precedence: the top-worship god's faction (whenever the location
 * has recorded worship data — even a single 0-share entry counts, since `mortal.worship`'s fold
 * always ships a full replacement map, so any entry means the mortal sim has run for this
 * region) > the highest-power living occupant's faction > `'none'`. */
export function locationFaction(locationId: string, world: WorldState): Faction {
  const state = world.locations[locationId];
  const [topGod] = topWorshipGod(state?.worship);
  if (topGod) {
    const faction = world.agents[topGod]?.faction;
    if (faction) {
      return faction as Faction;
    }
  }

  const occupant = highestPowerOccupant(locationId, world);
  if (occupant) {
    const faction = world.agents[occupant]?.faction;
    if (faction) {
      return faction as Faction;
    }
  }

  return 'none';
}
