import type { Scenario } from '../config.js';
import {
  AgentAdjustedPayloadSchema,
  ToolForgedPayloadSchema,
  TriggerExpiredPayloadSchema,
  TriggerFiredPayloadSchema,
  TriggerSetPayloadSchema,
} from '../events.js';
import type { SimEvent } from '../events.js';
import type { AgentId, LocationId } from '../ids.js';
import type { AgentState, LocationState, OathState, TriggerState, WorldState } from '../state.js';

/** `Persona` has no explicit id field; the agent id is its lowercased `name`. */
function personaAgentId(name: string): AgentId {
  return name.toLowerCase();
}

/** The scenario's starting world state, before any events have been folded in. */
function initialWorldState(scenario: Scenario): WorldState {
  const agents: Record<AgentId, AgentState> = {};
  for (const persona of scenario.agents) {
    const id = personaAgentId(persona.name);
    agents[id] = {
      id,
      name: persona.name,
      domain: persona.domain,
      faction: persona.faction,
      location: persona.startingLocation,
      power: persona.startingPower,
      alive: true,
      modelTier: persona.modelTier,
      tools: [...persona.tools].sort(),
    };
  }

  const locations: Record<LocationId, LocationState> = {};
  for (const [id, cfg] of Object.entries(scenario.locations)) {
    locations[id] = {
      id,
      name: cfg.name,
      connections: { ...cfg.connections },
      capacity: cfg.capacity,
      properties: { ...cfg.properties },
      population: cfg.population,
      worship: {},
    };
  }

  return { tick: 0, agents, locations, oaths: [], activeTriggers: [] };
}

/**
 * Pure fold: applies one event to a `WorldState`, returning a new state (never mutates its
 * input). Unrecognised event types pass through unchanged except for advancing `tick`, so
 * folding stays forward-compatible with event types future tasks introduce.
 *
 * Deterministic: never relies on `Object.keys`/`for...in` iteration order for output shape —
 * lists that need a stable order (`oaths`, `activeTriggers`) are explicitly sorted by id.
 */
export function foldWorld(state: WorldState, ev: SimEvent): WorldState {
  const next: WorldState = { ...state, tick: ev.tick };

  switch (ev.type) {
    case 'agent.moved': {
      const payload = ev.payload as { from: string; to: string };
      const agentId = ev.actor;
      const agent = agentId ? next.agents[agentId] : undefined;
      if (agentId && agent) {
        next.agents = { ...next.agents, [agentId]: { ...agent, location: payload.to } };
      }
      return next;
    }

    case 'power.changed': {
      const payload = ev.payload as { agent: string; delta: number; reason: string };
      const agent = next.agents[payload.agent];
      if (agent) {
        // Clamped at 0: a lethal `smite` (or any delta larger than current power) must not
        // leave the agent's power negative in the projected world — `agent.died` (emitted
        // alongside, computed from the unclamped delta) is what actually marks the kill.
        next.agents = {
          ...next.agents,
          [payload.agent]: { ...agent, power: Math.max(0, agent.power + payload.delta) },
        };
      }
      return next;
    }

    case 'agent.died': {
      const agentId = ev.target ?? ev.actor;
      const agent = agentId ? next.agents[agentId] : undefined;
      if (agentId && agent) {
        next.agents = { ...next.agents, [agentId]: { ...agent, alive: false } };
      }
      return next;
    }

    case 'oath.sworn': {
      const payload = ev.payload as {
        id: string;
        sworn_to: string | null;
        condition: string;
        penalty: number;
      };
      const oath: OathState = {
        id: payload.id,
        sworn_by: (ev.actor as AgentId) ?? '',
        sworn_to: payload.sworn_to,
        tick_sworn: ev.tick,
        condition: payload.condition,
        penalty: payload.penalty,
        status: 'active',
      };
      next.oaths = sortById([...next.oaths.filter((o) => o.id !== oath.id), oath]);
      return next;
    }

    case 'oath.broken':
    case 'oath.upheld': {
      const oathId = ev.target;
      const status = ev.type === 'oath.broken' ? 'broken' : 'upheld';
      next.oaths = next.oaths.map((o) => (o.id === oathId ? { ...o, status } : o));
      return next;
    }

    // Task 10, real shape (see MortalWorshipPayloadSchema, core/events.ts): a full replacement
    // of the location's post-drift worship distribution, not an incremental per-god delta —
    // corrects the speculative shape carried ahead of this task.
    case 'mortal.worship': {
      const payload = ev.payload as { location: string; worship: Record<string, number> };
      const loc = next.locations[payload.location];
      if (loc) {
        next.locations = {
          ...next.locations,
          [payload.location]: { ...loc, worship: { ...payload.worship } },
        };
      }
      return next;
    }

    // Task 10 (see MortalPopulationPayloadSchema, core/events.ts): an absolute population delta
    // at one location — baseline growth every tick, or a fate card's populationPct delta.
    case 'mortal.population': {
      const payload = ev.payload as { location: string; delta: number };
      const loc = next.locations[payload.location];
      if (loc) {
        const population = Math.max(0, loc.population + payload.delta);
        next.locations = { ...next.locations, [payload.location]: { ...loc, population } };
      }
      return next;
    }

    // Critical 2 fix: the `adjust` intervention lever (Task 12, Spec §A8) previously had no fold
    // case at all — `agent.adjusted` was emitted but never applied, so `revokeTool`/`grantTool`/
    // `modelTier` were pure simulation no-ops. Applies whichever fields the payload carries:
    // `revokeTool`/`grantTool` splice `agent.tools` (kept sorted, matching every other tools
    // mutation in this fold — `tool.forged` above, `initialWorldState`), `modelTier` overwrites
    // `agent.modelTier` outright. Zod-parsed defensively (same reasoning as `tool.forged`): an
    // operator-constructed intervention body isn't as trustworthy as the engine's own internally
    // generated events.
    case 'agent.adjusted': {
      const parsed = AgentAdjustedPayloadSchema.safeParse(ev.payload);
      if (!parsed.success) {
        return next;
      }
      const { agent: agentId, revokeTool, grantTool, modelTier } = parsed.data;
      const agent = next.agents[agentId];
      if (!agent) {
        return next;
      }
      let tools = agent.tools;
      if (revokeTool !== undefined) {
        tools = tools.filter((t) => t !== revokeTool);
      }
      if (grantTool !== undefined && !tools.includes(grantTool)) {
        tools = [...tools, grantTool].sort();
      }
      next.agents = {
        ...next.agents,
        [agentId]: {
          ...agent,
          tools,
          ...(modelTier !== undefined ? { modelTier } : {}),
        },
      };
      return next;
    }

    // Task 13, real shape (see ToolForgedPayloadSchema, core/events.ts): the full ForgedToolSpec,
    // not a bare `tool` id string — corrects the speculative shape carried ahead of this task.
    // Only the spec's `id` is folded into the agent's tool grant here; the spec itself is
    // projected separately, straight from the log, by `engine/forge/runtime.ts`'s
    // `projectForgedTools` (a Tool's behaviour isn't representable in `WorldState`).
    //
    // Zod-parsed defensively (unlike every other case here, which trusts `SimEvent.payload`'s
    // shape): a `tool.forged` event from an old/foreign log — a pre-Task-13 speculative payload,
    // or a future/incompatible spec shape — must not crash a replay just because this fold
    // dereferences into it. `foldWorld` skips (returns state unchanged) rather than throwing;
    // true schema migrations across incompatible log versions are config versioning's job
    // (Spec §6.3), not something this fold should paper over by guessing.
    case 'tool.forged': {
      const parsed = ToolForgedPayloadSchema.safeParse(ev.payload);
      if (!parsed.success) {
        return next;
      }
      const { agent: agentId, spec } = parsed.data;
      const agent = next.agents[agentId];
      if (agent && !agent.tools.includes(spec.id)) {
        next.agents = {
          ...next.agents,
          [agentId]: { ...agent, tools: [...agent.tools, spec.id].sort() },
        };
      }
      return next;
    }

    // Task 13: same defensive-parse treatment as `tool.forged` above — an old/foreign log's
    // `trigger.set` must not crash a replay just because this fold dereferences straight into its
    // (schema-shaped, but never previously validated here) payload.
    case 'trigger.set': {
      const parsed = TriggerSetPayloadSchema.safeParse(ev.payload);
      if (!parsed.success) {
        return next;
      }
      const trigger: TriggerState = { ...parsed.data };
      next.activeTriggers = sortById([
        ...next.activeTriggers.filter((t) => t.id !== trigger.id),
        trigger,
      ]);
      return next;
    }

    // Marker-only: `trigger.fired` carries no state to fold (the effect it fired is emitted as
    // its own separate events, folded by their own cases above) — validated here purely so a
    // malformed payload is a documented no-op rather than an unvalidated assumption some future
    // change to this case could silently rely on.
    case 'trigger.fired': {
      void TriggerFiredPayloadSchema.safeParse(ev.payload);
      return next;
    }

    case 'trigger.expired': {
      const parsed = TriggerExpiredPayloadSchema.safeParse(ev.payload);
      if (!parsed.success) {
        return next;
      }
      const triggerId = ev.target;
      next.activeTriggers = next.activeTriggers.filter((t) => t.id !== triggerId);
      return next;
    }

    // 'fate.applied' (speculative, pre-Task-10) is deleted: the real contract has `fate.struck`
    // (a marker event only — no location state to fold) plus the card's deltas expressed as
    // ordinary `mortal.population`/`mortal.worship` events, both already folded above.
    default:
      return next;
  }
}

function sortById<T extends { id: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Pure fold over a full event list, starting from the scenario's initial state. */
export function projectWorld(scenario: Scenario, events: SimEvent[]): WorldState {
  const ordered = [...events].sort((a, b) => a.tick - b.tick || a.seq - b.seq);
  return ordered.reduce(foldWorld, initialWorldState(scenario));
}

/**
 * Filters `events` to what `agent` could observe: public events, private events listing the
 * agent, location events the agent was physically present for (per `worldAt(tick)` — the
 * projected state *at* that event's tick), and the agent's own actor events. `hidden` events
 * are excluded unconditionally, even the agent's own.
 */
export function visibleTo(
  agent: AgentId,
  events: SimEvent[],
  worldAt: (tick: number) => WorldState,
): SimEvent[] {
  return events.filter((ev) => {
    if (ev.visibility.kind === 'hidden') {
      return false;
    }
    if (ev.actor === agent) {
      return true;
    }
    switch (ev.visibility.kind) {
      case 'public':
        return true;
      case 'private':
        return ev.visibility.agents.includes(agent);
      case 'location': {
        const world = worldAt(ev.tick);
        return world.agents[agent]?.location === ev.visibility.location;
      }
    }
  });
}
