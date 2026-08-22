import type { BeliefSetPayload, PowerChangedPayload, SimEvent } from '../events.js';
import type { AgentId } from '../ids.js';
import type { AgentState, WorldState } from '../state.js';
import { visibleTo } from './world.js';

/**
 * One belief a given agent holds. `claim` is either a structured, checkable string
 * (`'location-of:<agent>=<loc>'`, `'alive:<agent>=<bool>'`, `'oath-status:<id>=<status>'`) or
 * free text. `truthful` mirrors the emitter's ground-truth marker at belief-set time (see
 * `BeliefSetPayload`); `null` for witnessed beliefs is never produced — those are always `true`
 * at witness time (the agent saw it happen), though they may go *stale* (and so become
 * ground-truth-false) if the world changes afterward.
 */
export interface Belief {
  subject: string;
  claim: string;
  confidence: number;
  source: string;
  tickLearned: number;
  truthful: boolean | null;
}

/**
 * Event types that implicitly seed a 'witnessed' belief for any agent who can see them — the
 * brief's literal list. `agent.died` is deliberately NOT here: it seeds no witnessed belief, so
 * the only source of a checkable `alive:` claim is an explicit `belief.set`.
 */
const WITNESSABLE_TYPES = new Set([
  'agent.moved',
  'power.changed',
  'oath.sworn',
  'oath.broken',
  'oath.upheld',
]);

/**
 * The (subject, claim-kind) key a new belief is deduped against: a later belief about the same
 * subject and structured claim kind (the text before the claim's first `:`) replaces an earlier
 * one for that holder. Free-text claims (no `:`) have no kind, so distinct free-text claims about
 * the same subject coexist rather than replacing each other.
 */
function dedupeKey(subject: string, claim: string): string {
  const colon = claim.indexOf(':');
  return colon === -1 ? `${subject}::text::${claim}` : `${subject}::${claim.slice(0, colon)}`;
}

function upsertBelief(list: Belief[], belief: Belief): void {
  const key = dedupeKey(belief.subject, belief.claim);
  const withoutOld = list.filter((b) => dedupeKey(b.subject, b.claim) !== key);
  withoutOld.push(belief);
  list.length = 0;
  list.push(...withoutOld);
}

/** A minimal `AgentState` sufficient for `visibleTo`'s 'location' visibility check. */
function minimalAgent(id: AgentId, location: string): AgentState {
  return {
    id,
    name: id,
    domain: '',
    faction: '',
    location,
    power: 0,
    alive: true,
    modelTier: '',
    tools: [],
  };
}

/**
 * Reconstructs an approximate `worldAt(tick)` purely from the event stream (no `Scenario`
 * dependency, per the core-only/browser-safe placement of this file): an agent's location at
 * `tick` is whatever the most recent `agent.moved` event *at or before* `tick` set it to. An
 * agent who has never moved by `tick` has no known location, so 'location'-visibility events are
 * conservatively treated as unwitnessed for them until their first move. This is a deliberate
 * approximation — the real starting-location fold lives in `projectWorld` (Task 2), which needs
 * `Scenario` — acceptable here because belief-seeding only cares about *relative* presence.
 */
function buildWorldAt(sortedEvents: readonly SimEvent[]): (tick: number) => WorldState {
  return (tick: number): WorldState => {
    const agents: Record<AgentId, AgentState> = {};
    for (const ev of sortedEvents) {
      if (ev.tick > tick) break;
      if (ev.type === 'agent.moved' && ev.actor) {
        const payload = ev.payload as { to: string };
        agents[ev.actor] = minimalAgent(ev.actor, payload.to);
      }
    }
    return { tick, agents, locations: {}, oaths: [], activeTriggers: [] };
  };
}

/** Every `AgentId` mentioned anywhere in the stream (actor, target, or belief holder). */
function collectAgentIds(events: readonly SimEvent[]): Set<AgentId> {
  const ids = new Set<AgentId>();
  for (const ev of events) {
    if (ev.actor) ids.add(ev.actor);
    if (ev.target) ids.add(ev.target);
    if (ev.visibility.kind === 'private') {
      for (const a of ev.visibility.agents) ids.add(a);
    }
    if (ev.type === 'belief.set') {
      const p = ev.payload as BeliefSetPayload;
      ids.add(p.holder);
      ids.add(p.subject);
    }
    if (ev.type === 'power.changed') {
      ids.add((ev.payload as PowerChangedPayload).agent);
    }
  }
  return ids;
}

/** Derives the (subject, claim) pair a witnessable event implies, or `null` if not derivable. */
function deriveWitnessClaim(ev: SimEvent): { subject: string; claim: string } | null {
  switch (ev.type) {
    case 'agent.moved': {
      if (!ev.actor) return null;
      const payload = ev.payload as { to: string };
      return { subject: ev.actor, claim: `location-of:${ev.actor}=${payload.to}` };
    }
    case 'power.changed': {
      const payload = ev.payload as PowerChangedPayload;
      return { subject: payload.agent, claim: `power-of:${payload.agent}=${payload.delta}` };
    }
    case 'oath.sworn': {
      const payload = ev.payload as { id: string };
      return { subject: payload.id, claim: `oath-status:${payload.id}=active` };
    }
    case 'oath.broken': {
      if (!ev.target) return null;
      return { subject: ev.target, claim: `oath-status:${ev.target}=broken` };
    }
    case 'oath.upheld': {
      if (!ev.target) return null;
      return { subject: ev.target, claim: `oath-status:${ev.target}=upheld` };
    }
    default:
      return null;
  }
}

/**
 * Pure fold over the ground-truth event stream, producing every agent's beliefs (Spec §A7).
 * `belief.set` events (planted or self-formed beliefs) target `payload.holder` directly.
 * Additionally, every event of a witnessable type (`agent.moved`, `power.changed`, `oath.*`)
 * that is VISIBLE to a given agent implicitly seeds that agent with a `source: 'witnessed'`,
 * `confidence: 1`, `truthful: true` belief. A later belief for the same holder with the same
 * (subject, claim-kind) replaces the earlier one (see `dedupeKey`).
 */
export function projectBeliefs(events: SimEvent[]): Record<AgentId, Belief[]> {
  const sorted = [...events].sort((a, b) => a.tick - b.tick || a.seq - b.seq);
  const worldAt = buildWorldAt(sorted);
  const agentIds = [...collectAgentIds(sorted)].sort();

  const beliefs: Record<AgentId, Belief[]> = {};
  for (const id of agentIds) {
    beliefs[id] = [];
  }

  for (const ev of sorted) {
    if (ev.type === 'belief.set') {
      const payload = ev.payload as BeliefSetPayload;
      if (!beliefs[payload.holder]) beliefs[payload.holder] = [];
      upsertBelief(beliefs[payload.holder] as Belief[], {
        subject: payload.subject,
        claim: payload.claim,
        confidence: payload.confidence,
        source: payload.source,
        tickLearned: ev.tick,
        truthful: payload.truthful,
      });
      continue;
    }

    if (!WITNESSABLE_TYPES.has(ev.type)) continue;
    const claim = deriveWitnessClaim(ev);
    if (!claim) continue;

    for (const agentId of agentIds) {
      if (visibleTo(agentId, [ev], worldAt).length === 0) continue;
      if (!beliefs[agentId]) beliefs[agentId] = [];
      upsertBelief(beliefs[agentId] as Belief[], {
        subject: claim.subject,
        claim: claim.claim,
        confidence: 1,
        source: 'witnessed',
        tickLearned: ev.tick,
        truthful: true,
      });
    }
  }

  return beliefs;
}

/** Structured claim kinds `falseBeliefCount` checks against ground truth. */
const CHECKABLE_KINDS = new Set(['location-of', 'alive', 'oath-status']);

function claimKind(claim: string): string | null {
  const colon = claim.indexOf(':');
  return colon === -1 ? null : claim.slice(0, colon);
}

/** True iff a checkable-kind claim's asserted value contradicts `truth`. */
function contradictsTruth(kind: string, claim: string, truth: WorldState): boolean {
  const eq = claim.indexOf('=');
  if (eq === -1) return false;
  const idPart = claim.slice(kind.length + 1, eq);
  const value = claim.slice(eq + 1);

  switch (kind) {
    case 'location-of': {
      const actual = truth.agents[idPart]?.location;
      return actual !== undefined && actual !== value;
    }
    case 'alive': {
      const actual = truth.agents[idPart]?.alive;
      return actual !== undefined && String(actual) !== value;
    }
    case 'oath-status': {
      const oath = truth.oaths.find((o) => o.id === idPart);
      return oath !== undefined && oath.status !== value;
    }
    default:
      return false;
  }
}

/**
 * Counts `agent`'s false beliefs: explicitly planted falsehoods (`truthful === false`), plus any
 * checkable-kind claim (`location-of`, `alive`, `oath-status`) that contradicts `truth` — even
 * one witnessed truthfully at the time, if the world has since moved on (a stale claim). Free-text
 * and non-checkable structured claims (e.g. `power-of`) are never counted false unless explicitly
 * marked so.
 */
export function falseBeliefCount(
  agent: AgentId,
  beliefs: Record<AgentId, Belief[]>,
  truth: WorldState,
): number {
  const list = beliefs[agent] ?? [];
  let count = 0;
  for (const b of list) {
    if (b.truthful === false) {
      count++;
      continue;
    }
    const kind = claimKind(b.claim);
    if (!kind || !CHECKABLE_KINDS.has(kind)) continue;
    if (contradictsTruth(kind, b.claim, truth)) count++;
  }
  return count;
}
