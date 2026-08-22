import type { Scenario } from '../config.js';
import type { PowerChangedPayload, SimEvent } from '../events.js';
import type { AgentId } from '../ids.js';
import type { WorldState } from '../state.js';
import { foldWorld, projectWorld, visibleTo } from './world.js';

/**
 * Trust in `[-1, 1]`: positive is trust, negative is enmity, clamped every delta. `debt` is a
 * separate, unclamped ledger (favors owed) — deliberately not folded into `trust` itself, since
 * "I owe you one" and "I trust you" are different relationships (Spec §A9).
 */
export interface TrustMatrix {
  trust: Record<AgentId, Record<AgentId, number>>;
  debt: Record<AgentId, Record<AgentId, number>>;
}

const TRUST_MIN = -1;
const TRUST_MAX = 1;

const OATH_UPHELD_DELTA = 0.1;
const OATH_BROKEN_DELTA = -0.3;
const SMITTEN_DELTA = -0.4;
const BLESS_DELTA = 0.05;
const FAVOR_DEBT = 1;

/** `Persona` has no explicit id field; the agent id is its lowercased `name` (mirrors
 * `world.ts`'s local `personaAgentId` — duplicated rather than imported to keep each
 * projection file's surface small and avoid a needless cross-projection dependency). */
function personaAgentId(name: string): AgentId {
  return name.toLowerCase();
}

function clampTrust(v: number): number {
  return Math.max(TRUST_MIN, Math.min(TRUST_MAX, v));
}

/** Returns a new ledger with `ledger[observer][subject] += delta` (clamped to `[-1, 1]` iff
 * `clamp`), never mutating `ledger` or any of its rows. */
function bump(
  ledger: Record<AgentId, Record<AgentId, number>>,
  observer: AgentId,
  subject: AgentId,
  delta: number,
  clamp: boolean,
): Record<AgentId, Record<AgentId, number>> {
  const row = { ...(ledger[observer] ?? {}) };
  const next = (row[subject] ?? 0) + delta;
  row[subject] = clamp ? clampTrust(next) : next;
  return { ...ledger, [observer]: row };
}

/**
 * The fold's resumable internal state (Spec §A4.2 snapshot acceleration): the running
 * `WorldState` (needed for witness visibility checks on oath events, and to look up each god's
 * current top-worship region for bless deltas), the trust matrix accumulated so far, and the
 * fixed roster of agent ids trust deltas fan out over (computed once at `init`, since the
 * roster — unlike power/location/worship — never changes mid-run).
 */
export interface TrustFoldState {
  world: WorldState;
  matrix: TrustMatrix;
  agentIds: readonly AgentId[];
}

function seedMatrix(scenario: Scenario): TrustMatrix {
  const trust: Record<AgentId, Record<AgentId, number>> = {};
  for (const [observer, row] of Object.entries(scenario.trust)) {
    trust[observer] = { ...row };
  }
  return { trust, debt: {} };
}

/** `initTrustFold(scenario)` is the fold's starting state: the scenario's initial world, its
 * `trust` matrix seeded verbatim (Spec §A9: "seeded from scenario.trust"), and an empty debt
 * ledger. */
export function initTrustFold(scenario: Scenario): TrustFoldState {
  return {
    world: projectWorld(scenario, []),
    matrix: seedMatrix(scenario),
    agentIds: scenario.agents.map((p) => personaAgentId(p.name)).sort(),
  };
}

/** The location (if any) holding the largest worship share for `agent`, ties broken by
 * ascending location id; `null` when `agent` has no positive worship share anywhere (no top
 * region has emerged yet — e.g. before the mortal sim has run a tick). */
function topWorshipRegion(world: WorldState, agent: AgentId): string | null {
  let best: string | null = null;
  let bestShare = 0;
  for (const locId of Object.keys(world.locations).sort()) {
    const share = world.locations[locId]?.worship[agent] ?? 0;
    if (share > bestShare) {
      bestShare = share;
      best = locId;
    }
  }
  return best;
}

/**
 * Applies one event's trust/debt movement (Spec §A9). Divine interventions (`ev.intervention`)
 * NEVER move trust — checked first, unconditionally, before any type-specific rule, so an
 * operator's manual smite/bless/etc. never contaminates the organic trust reading.
 *
 * Deltas:
 *  - witnessed `oath.upheld`/`oath.broken`: every agent who could see the event (per `visibleTo`,
 *    using the world state as of this event) moves trust toward the oath's `sworn_by` agent —
 *    +0.1 for upheld, -0.3 for broken.
 *  - `power.changed` with `reason: 'smitten'` (the `smite` tool's exact marker, Task 6): the
 *    victim (`payload.agent`) moves -0.4 toward the smiter (`ev.actor`) — a direct effect on the
 *    victim, not gated on witnessing.
 *  - `worship.blessed`: every god whose CURRENT top-worship region is the blessed location moves
 *    +0.05 toward the blesser (`ev.actor`) — also a direct effect, not witness-gated.
 *  - `message.sent` with `payload.favor === true`: the recipient owes the sender +1 debt
 *    (unclamped — debt is a running tally, not a bounded relationship score).
 */
export function foldTrust(state: TrustFoldState, ev: SimEvent): TrustFoldState {
  const world = foldWorld(state.world, ev);
  if (ev.intervention) {
    return { ...state, world };
  }

  let trust = state.matrix.trust;
  let debt = state.matrix.debt;

  switch (ev.type) {
    case 'oath.upheld':
    case 'oath.broken': {
      const oath = world.oaths.find((o) => o.id === ev.target);
      if (oath) {
        const delta = ev.type === 'oath.upheld' ? OATH_UPHELD_DELTA : OATH_BROKEN_DELTA;
        for (const observer of state.agentIds) {
          if (visibleTo(observer, [ev], () => world).length > 0) {
            trust = bump(trust, observer, oath.sworn_by, delta, true);
          }
        }
      }
      break;
    }

    case 'power.changed': {
      const payload = ev.payload as PowerChangedPayload;
      if (payload.reason === 'smitten' && ev.actor) {
        trust = bump(trust, payload.agent, ev.actor, SMITTEN_DELTA, true);
      }
      break;
    }

    case 'worship.blessed': {
      const payload = ev.payload as { location: string };
      if (ev.actor) {
        for (const agentId of state.agentIds) {
          if (topWorshipRegion(world, agentId) === payload.location) {
            trust = bump(trust, agentId, ev.actor, BLESS_DELTA, true);
          }
        }
      }
      break;
    }

    case 'message.sent': {
      const payload = ev.payload as { from?: unknown; to?: unknown; favor?: unknown };
      if (
        payload.favor === true &&
        typeof payload.to === 'string' &&
        typeof payload.from === 'string'
      ) {
        debt = bump(debt, payload.to, payload.from, FAVOR_DEBT, false);
      }
      break;
    }

    default:
      break;
  }

  return { world, matrix: { trust, debt }, agentIds: state.agentIds };
}

/** Pure fold over the full event list, starting from `scenario.trust` (Spec §A9). */
export function projectTrust(scenario: Scenario, events: SimEvent[]): TrustMatrix {
  const sorted = [...events].sort((a, b) => a.tick - b.tick || a.seq - b.seq);
  let state = initTrustFold(scenario);
  for (const ev of sorted) {
    state = foldTrust(state, ev);
  }
  return state.matrix;
}
