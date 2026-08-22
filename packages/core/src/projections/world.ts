import type { Scenario } from '../config.js';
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

    // Best-effort shape ahead of the mortal sim (Task 11): a worship-share delta for one god
    // at one location.
    case 'mortal.worship': {
      const payload = ev.payload as { location: string; agent: string; delta: number };
      const loc = next.locations[payload.location];
      if (loc) {
        const worship = {
          ...loc.worship,
          [payload.agent]: (loc.worship[payload.agent] ?? 0) + payload.delta,
        };
        next.locations = { ...next.locations, [payload.location]: { ...loc, worship } };
      }
      return next;
    }

    case 'tool.forged': {
      const payload = ev.payload as { agent: string; tool: string };
      const agent = next.agents[payload.agent];
      if (agent && !agent.tools.includes(payload.tool)) {
        next.agents = {
          ...next.agents,
          [payload.agent]: { ...agent, tools: [...agent.tools, payload.tool].sort() },
        };
      }
      return next;
    }

    case 'trigger.set': {
      const payload = ev.payload as {
        id: string;
        owner: string;
        toolId: string;
        condition: unknown;
        expiresTick: number | null;
      };
      const trigger: TriggerState = {
        id: payload.id,
        owner: payload.owner,
        toolId: payload.toolId,
        condition: payload.condition,
        expiresTick: payload.expiresTick,
      };
      next.activeTriggers = sortById([
        ...next.activeTriggers.filter((t) => t.id !== trigger.id),
        trigger,
      ]);
      return next;
    }

    case 'trigger.expired': {
      const triggerId = ev.target;
      next.activeTriggers = next.activeTriggers.filter((t) => t.id !== triggerId);
      return next;
    }

    // Best-effort shape ahead of fate cards (Task 10): a proportional population change at
    // one location.
    case 'fate.applied': {
      const payload = ev.payload as { location: string; populationPct?: number };
      const loc = next.locations[payload.location];
      if (loc && typeof payload.populationPct === 'number') {
        const population = Math.max(0, Math.round(loc.population * (1 + payload.populationPct)));
        next.locations = { ...next.locations, [payload.location]: { ...loc, population } };
      }
      return next;
    }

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
