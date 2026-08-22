import type { AgentId, FateCard, NewEvent, WorldState } from '@theogony/core';

/**
 * Applies a fate card's deltas against `state` (Spec §B3.7), returning `fate.struck` plus the
 * card's own delta events. Pure: no rng, no model calls — deltas are fixed percentages/amounts
 * read straight off the card.
 *
 * `intervention` is an explicit param, not decided internally: the brief leaves the choice open
 * ("takes no intervention param OR takes it explicitly"). An explicit param was chosen because
 * `applyFateCard` has no way to know its own caller — Task 12's operator lever calls this with
 * `true` (a deliberate divine intervention); a future trigger-condition evaluator (not wired by
 * this task — see mortals.test.ts and the task report for why trigger evaluation itself is out of
 * this task's scope) would call it with `false`. Baking a default in here would silently pick one
 * of those callers over the other.
 *
 * Every emitted event: `actor: null`, `visibility: { kind: 'public' }` — same as `stepMortals`.
 * `fate.struck` carries no `location` (a card can list several `affectedLocations`; no single
 * location is more "the" location than another).
 *
 * Event shapes reuse `stepMortals`'s own contract rather than inventing new ones:
 *  - `deltas.populationPct`: one `mortal.population` per affected location, `delta` = the
 *    location's current population scaled by `populationPct` and rounded (so `-0.5` halves it,
 *    matching the brief's "famine card halves population").
 *  - `deltas.worshipPct`: one `mortal.worship` per affected location whose worship map is
 *    non-empty, scaling every god's existing share by `(1 + worshipPct)` and renormalizing (via
 *    the same `normalize` `stepMortals` uses) so shares still sum to 1. A location with no
 *    worship yet is left alone — there's nothing to scale.
 *  - `deltas.powerDelta`: one `power.changed` per listed agent, `reason: 'fate'` (kept distinct
 *    from `stepMortals`'s `reason: 'worship'` — a fate card's power delta isn't worship income).
 *    Global, not per-location: a card's power effect on a god doesn't depend on where they are.
 */
export function applyFateCard(
  card: FateCard,
  state: WorldState,
  intervention: boolean,
): NewEvent[] {
  const events: NewEvent[] = [
    {
      type: 'fate.struck',
      actor: null,
      target: null,
      location: null,
      visibility: { kind: 'public' },
      payload: { card: card.id, name: card.name },
      intervention,
    },
  ];

  const { populationPct, worshipPct, powerDelta } = card.deltas;

  for (const locationId of card.affectedLocations) {
    const loc = state.locations[locationId];
    if (!loc) {
      continue;
    }

    if (typeof populationPct === 'number') {
      const delta = Math.round(loc.population * populationPct);
      if (delta !== 0) {
        events.push({
          type: 'mortal.population',
          actor: null,
          target: null,
          location: locationId,
          visibility: { kind: 'public' },
          payload: { location: locationId, delta },
          intervention,
        });
      }
    }

    if (typeof worshipPct === 'number' && Object.keys(loc.worship).length > 0) {
      const scaled = normalize(
        Object.fromEntries(
          Object.entries(loc.worship).map(([agent, share]) => [agent, share * (1 + worshipPct)]),
        ),
      );
      events.push({
        type: 'mortal.worship',
        actor: null,
        target: null,
        location: locationId,
        visibility: { kind: 'public' },
        payload: { location: locationId, worship: scaled },
        intervention,
      });
    }
  }

  if (powerDelta) {
    for (const agentId of Object.keys(powerDelta).sort()) {
      const delta = powerDelta[agentId] ?? 0;
      if (delta !== 0) {
        events.push({
          type: 'power.changed',
          actor: null,
          target: agentId,
          location: null,
          visibility: { kind: 'public' },
          payload: { agent: agentId, delta, reason: 'fate' },
          intervention,
        });
      }
    }
  }

  return events;
}

/** Same zero-sum-safe normalization `stepMortals` uses (kept local rather than exported from
 * `sim.ts`, since fate cards' scaling isn't a worship-drift computation — it just needs the same
 * "never divide by zero" guarantee). */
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
