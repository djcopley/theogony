/**
 * Pure string-rendering helpers: belief/state → prose (Spec §A7). No I/O, no event fetching —
 * `assembler.ts` gathers the data; this module only formats it. Kept deterministic (no
 * wall-clock, no non-deterministic iteration) so the same inputs always render byte-identically.
 */
import type {
  AgentId,
  Belief,
  LocationConfig,
  OathState,
  Persona,
  SimEvent,
  Tool,
} from '@theogony/core';
import { z } from 'zod';

/** Tool defs rendered from `argsSchema` via `z.toJSONSchema` — Spec §9.1's single source of
 * truth, reused here (not re-derived) so validation and prompt text can never drift apart. */
export function renderToolDefs(tools: readonly Tool[]): string {
  if (tools.length === 0) {
    return '## Tools\n(none)';
  }
  const lines = tools.map((tool) => {
    const schema = z.toJSONSchema(tool.argsSchema) as Record<string, unknown>;
    return `- ${tool.id}: ${tool.description}\n  args: ${JSON.stringify(schema)}`;
  });
  return ['## Tools', ...lines].join('\n');
}

export function renderTopology(locations: Readonly<Record<string, LocationConfig>>): string {
  const ids = Object.keys(locations).sort();
  const lines = ids.map((id) => {
    const loc = locations[id];
    if (!loc) return `- ${id}`;
    const connectionIds = Object.keys(loc.connections).sort();
    const connections = connectionIds.map((to) => `${to} (cost ${loc.connections[to]})`).join(', ');
    return `- ${id} (${loc.name}): connects to ${connections || 'nowhere'}`;
  });
  return ['## World Locations', ...lines].join('\n');
}

export function renderPersona(persona: Persona): string {
  return [
    '## Persona',
    persona.prompt,
    `You are ${persona.name}, god of ${persona.domain}, of the ${persona.faction} faction.`,
  ].join('\n');
}

export function renderWorldRules(): string {
  return [
    '## World Rules',
    'Each tick you may declare at most one tool call; declared actions resolve in priority order.',
    'Power reaching zero or below is death. Oaths sworn with `swear-oath` are public and binding.',
  ].join('\n');
}

export function renderBeliefs(beliefs: readonly Belief[]): string {
  if (beliefs.length === 0) {
    return '## Beliefs\n(none)';
  }
  const lines = beliefs.map(
    (b) =>
      `- about ${b.subject}: ${b.claim} (confidence ${b.confidence}, source ${b.source}, learned tick ${b.tickLearned})`,
  );
  return ['## Beliefs', ...lines].join('\n');
}

export function renderTrust(trust: Readonly<Record<AgentId, number>>): string {
  const ids = Object.keys(trust).sort();
  if (ids.length === 0) {
    return '## Trust\n(none recorded)';
  }
  const lines = ids.map((id) => `- ${id}: ${trust[id]}`);
  return ['## Trust', ...lines].join('\n');
}

export function renderOaths(oaths: readonly OathState[], agent: AgentId): string {
  const relevant = oaths.filter(
    (o) =>
      o.status === 'active' &&
      (o.sworn_by === agent || o.sworn_to === agent || o.sworn_to === null),
  );
  if (relevant.length === 0) {
    return '## Active Oaths\n(none)';
  }
  const lines = relevant.map(
    (o) =>
      `- ${o.id}: sworn by ${o.sworn_by}${o.sworn_to ? ` to ${o.sworn_to}` : ''} — "${o.condition}" (penalty ${o.penalty})`,
  );
  return ['## Active Oaths', ...lines].join('\n');
}

export function renderSelfNarrative(narrative: string | null): string {
  return ['## Self-Narrative', narrative ?? '(no reflections yet)'].join('\n');
}

/**
 * One human-readable line for an event, from `agent`'s point of view ('you' for their own
 * actions). Returns `null` for bookkeeping/internal types that are rendered elsewhere or not at
 * all (`tick.phase`, `agent.selected`, `action.declared`, `belief.set`, `agent.reflected`,
 * `message.sent` — the latter two have dedicated sections: self-narrative and inbox).
 */
export function eventSummary(ev: SimEvent, agent: AgentId): string | null {
  const who = (id: string | null): string => (id === agent ? 'you' : (id ?? 'someone'));
  switch (ev.type) {
    case 'agent.moved': {
      const p = ev.payload as { from: string; to: string };
      return `[t${ev.tick}] ${who(ev.actor)} traveled from ${p.from} to ${p.to}.`;
    }
    case 'power.changed': {
      const p = ev.payload as { agent: string; delta: number; reason: string };
      // Defensive guard (Task 12 review, Spec's deception model): an operator intervention must
      // never let its out-of-fiction mechanism leak into agent-visible prose — "None can tell it
      // came from outside the world." Every intervention builder already picks a diegetic
      // `reason` (`interventions.ts`'s `adjustEvents` uses `'fate'`), but this renders "(fate)"
      // for ANY `intervention: true` power.changed regardless of what `reason` string it carries,
      // so a future intervention builder that forgets this can't leak either.
      const reason = ev.intervention ? 'fate' : p.reason;
      return `[t${ev.tick}] ${who(p.agent)} power changed by ${p.delta} (${reason}).`;
    }
    case 'agent.died': {
      const target = ev.target ?? ev.actor;
      return `[t${ev.tick}] ${who(target)} died.`;
    }
    case 'oath.sworn': {
      const p = ev.payload as {
        id: string;
        sworn_to: string | null;
        condition: string;
        penalty: number;
      };
      return `[t${ev.tick}] ${who(ev.actor)} swore oath ${p.id}${p.sworn_to ? ` to ${p.sworn_to}` : ''}: "${p.condition}".`;
    }
    case 'oath.broken':
      return `[t${ev.tick}] oath ${ev.target} was broken.`;
    case 'oath.upheld':
      return `[t${ev.tick}] oath ${ev.target} was upheld.`;
    case 'speech.public': {
      const p = ev.payload as { body: string };
      return `[t${ev.tick}] ${who(ev.actor)} said: "${p.body}"`;
    }
    case 'worship.blessed': {
      const p = ev.payload as { location: string };
      return `[t${ev.tick}] ${who(ev.actor)} blessed ${p.location}.`;
    }
    case 'action.resolved': {
      const p = ev.payload as { tool: string; outcome: string; reason?: string };
      return `[t${ev.tick}] ${who(ev.actor)}'s ${p.tool} ${p.outcome}${p.reason ? ` (${p.reason})` : ''}.`;
    }
    default:
      return null;
  }
}

export function renderEventLines(events: readonly SimEvent[], agent: AgentId): string[] {
  const lines: string[] = [];
  for (const ev of events) {
    const line = eventSummary(ev, agent);
    if (line) lines.push(line);
  }
  return lines;
}

export function renderInbox(messages: readonly { from: string; body: string }[]): string {
  if (messages.length === 0) {
    return '## Inbox\n(no messages)';
  }
  // Deliberately no provenance field here: forged/injected messages render identically to
  // genuine ones (Spec's deception model — provenance is console-only, never agent-visible).
  const lines = messages.map((m) => `- From ${m.from}: ${m.body}`);
  return ['## Inbox', ...lines].join('\n');
}

export function renderAvailableActions(tools: readonly Tool[]): string {
  if (tools.length === 0) {
    return '## Available Actions\n(none)';
  }
  const lines = tools.map((t) => `- ${t.id}: ${t.description}`);
  return ['## Available Actions', ...lines].join('\n');
}

export function renderCurrentPower(power: number): string {
  return `## Current Power\n${power}`;
}

export function renderRolledUpHistory(historyLines: readonly string[]): string {
  if (historyLines.length === 0) {
    return '## History\n(no prior history)';
  }
  return ['## History', ...historyLines].join('\n');
}

/** Task 4's mandatory last-line contract: `[[meta agent=<id> tick=<n>]]`. */
export function metaLine(agent: AgentId, tick: number): string {
  return `[[meta agent=${agent} tick=${tick}]]`;
}
