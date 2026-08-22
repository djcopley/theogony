import type { AgentId, LocationId, NewEvent, RNG, SimEvent, WorldState } from '@theogony/core';

/**
 * Decay weight applied to a location's existing worship shares each tick, before this tick's
 * attention is mixed in (Spec §B3.7's `share' = normalize(share*0.95 + attention*0.05)`).
 */
const DECAY_WEIGHT = 0.95;
const ATTENTION_WEIGHT = 0.05;

/** Population grows this fraction per tick, before the location's `fertility` multiplier. */
const BASE_GROWTH_RATE = 0.01;

/** Worship converts to power at this rate: `floor(share * population / WORSHIP_TO_POWER_DIVISOR)`. */
const WORSHIP_TO_POWER_DIVISOR = 500;

/**
 * Normalizes a record of non-negative raw weights to shares summing to 1. Non-positive entries
 * are dropped first (a share can't be negative or zero-and-present). If every entry is dropped
 * (or the input is empty) — e.g. an empty region with no gods ever worshiped there — returns `{}`
 * rather than dividing by zero, so callers never see `NaN`.
 */
function normalize(raw: Record<AgentId, number>): Record<AgentId, number> {
  const positive = Object.entries(raw).filter(([, v]) => v > 0);
  const sum = positive.reduce((s, [, v]) => s + v, 0);
  if (sum <= 0) {
    return {};
  }
  const result: Record<AgentId, number> = {};
  for (const [agent, v] of positive) {
    result[agent] = v / sum;
  }
  return result;
}

/**
 * Raw (pre-normalize) attention weight per god "acting visibly" at `locationId` this tick (Spec
 * §B3.7): physically present (per `state`), speaking publicly in/covering the location
 * (`speech.public` with a matching `location`, or `visibility.kind === 'public'` — amplified
 * speech reaches every region), or blessing it (`worship.blessed` with a matching `location`,
 * which doubles that god's weight on top of any other reason they're already counted). A god
 * counted for more than one non-blessing reason (e.g. present AND speaking) still gets weight 1,
 * not summed — blessing is the only multiplier.
 */
function attentionWeights(
  state: WorldState,
  tickEvents: readonly SimEvent[],
  locationId: LocationId,
): Record<AgentId, number> {
  const acting = new Set<AgentId>();
  for (const agent of Object.values(state.agents)) {
    if (agent.alive && agent.location === locationId) {
      acting.add(agent.id);
    }
  }
  for (const ev of tickEvents) {
    if (!ev.actor) {
      continue;
    }
    if (
      ev.type === 'speech.public' &&
      (ev.location === locationId || ev.visibility.kind === 'public')
    ) {
      acting.add(ev.actor);
    }
  }

  const blessed = new Set<AgentId>();
  for (const ev of tickEvents) {
    if (ev.type === 'worship.blessed' && ev.actor && ev.location === locationId) {
      blessed.add(ev.actor);
    }
  }

  const weights: Record<AgentId, number> = {};
  for (const agent of acting) {
    weights[agent] = blessed.has(agent) ? 2 : 1;
  }
  // A blessing from a god not otherwise "acting" there this tick still counts (blessing is
  // itself a visible act at that location) — at weight 2, same as blessing on top of presence.
  for (const agent of blessed) {
    if (!(agent in weights)) {
      weights[agent] = 2;
    }
  }
  return weights;
}

/** This tick's post-drift worship shares for one location (Spec §B3.7 formula). */
function driftWorship(
  priorShare: Record<AgentId, number>,
  weights: Record<AgentId, number>,
): Record<AgentId, number> {
  const attention = normalize(weights);
  const keys = new Set([...Object.keys(priorShare), ...Object.keys(attention)]);
  const raw: Record<AgentId, number> = {};
  for (const agent of keys) {
    raw[agent] =
      (priorShare[agent] ?? 0) * DECAY_WEIGHT + (attention[agent] ?? 0) * ATTENTION_WEIGHT;
  }
  return normalize(raw);
}

/** `properties.fertility`, defaulting to 1 (neutral) when absent or non-numeric. */
function fertilityOf(properties: Record<string, number | boolean | string>): number {
  const f = properties.fertility;
  return typeof f === 'number' ? f : 1;
}

/**
 * Deterministic mortal population/worship sim (Spec §B3.7), run once per tick after resolution,
 * over every location with `population > 0`. Pure: reads `state` (projected through this tick's
 * resolved actions) and `tickEvents` (this tick's own events, to see who acted visibly where),
 * consults `rng` for nothing today (accepted only to mirror the resolver's injectable-RNG seam —
 * `TickMachine` forks it as `rng.fork('mortals:${tick}')`, same pattern as
 * `rng.fork('resolve:${tick}')` — so a future addition here, e.g. randomized trigger checks,
 * doesn't need a signature change), and returns new events. All emitted events: `actor: null`
 * (Spec §B3.7 — mortals/fate events have no divine actor), `visibility: { kind: 'public' }`.
 *
 * Per location, in order:
 *  1. Worship drift: `share' = normalize(share*0.95 + attention*0.05)`, attention split among
 *     gods acting visibly there this tick (see `attentionWeights`). Emits `mortal.worship`
 *     (the full post-drift share map) whenever the result is non-empty — every tick, once any
 *     god has ever been worshiped there, not only on a numeric change (steady-state drift under
 *     `normalize` reproduces the same shares, but re-emitting keeps this event synchronized with
 *     the `power.changed` income it funds, computed from this same drifted share below).
 *  2. Population growth: `delta = round(population * 0.01 * fertility)`. Emits
 *     `mortal.population` when `delta !== 0`.
 *  3. Worship -> power: each god with a positive drifted share gains
 *     `floor(share * population / 500)` power (`reason: 'worship'`), using this tick's grown
 *     population (step 2's result) — worship funds a share of the region's CURRENT populace, not
 *     its pre-growth one. Emits `power.changed` only when the gain is nonzero.
 */
export function stepMortals(
  state: WorldState,
  tickEvents: readonly SimEvent[],
  _rng: RNG,
): NewEvent[] {
  const events: NewEvent[] = [];
  const locationIds = Object.keys(state.locations).sort();

  for (const locationId of locationIds) {
    const loc = state.locations[locationId];
    if (!loc || loc.population <= 0) {
      continue;
    }

    const weights = attentionWeights(state, tickEvents, locationId);
    const driftedShare = driftWorship(loc.worship, weights);
    if (Object.keys(driftedShare).length > 0) {
      events.push({
        type: 'mortal.worship',
        actor: null,
        target: null,
        location: locationId,
        visibility: { kind: 'public' },
        payload: { location: locationId, worship: driftedShare },
        intervention: false,
      });
    }

    const fertility = fertilityOf(loc.properties);
    const growth = Math.round(loc.population * BASE_GROWTH_RATE * fertility);
    const newPopulation = Math.max(0, loc.population + growth);
    if (growth !== 0) {
      events.push({
        type: 'mortal.population',
        actor: null,
        target: null,
        location: locationId,
        visibility: { kind: 'public' },
        payload: { location: locationId, delta: growth },
        intervention: false,
      });
    }

    for (const agentId of Object.keys(driftedShare).sort()) {
      const share = driftedShare[agentId] ?? 0;
      const gain = Math.floor((share * newPopulation) / WORSHIP_TO_POWER_DIVISOR);
      if (gain !== 0) {
        events.push({
          type: 'power.changed',
          actor: null,
          target: agentId,
          location: locationId,
          visibility: { kind: 'public' },
          payload: { agent: agentId, delta: gain, reason: 'worship' },
          intervention: false,
        });
      }
    }
  }

  return events;
}
