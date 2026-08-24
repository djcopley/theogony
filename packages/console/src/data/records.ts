import type { AgentId, SimEvent, WorldState } from '@theogony/core';
import type { Outcome } from '../ds';
import { VERB_MAP } from '../views/verbs';

/* Records — the things the console's detail drawer can open.

   The design's drawer opens four kinds of record: an event, a message, a tool call and an oath.
   Three of those are the same underlying `SimEvent` seen from a different angle (a message IS a
   `message.sent` event; a tool call IS the `action.declared` event's payload plus its
   `action.resolved` verdict), and the fourth is a row of `WorldState.oaths`. So a record is
   addressed by a ref string — `event:ev_418_3`, `tool:ev_418_3`, `oath:oath_71b` — and resolved
   against the folded world plus the branch's events. Nothing here invents a field: every fact,
   body, link and jump the drawer shows comes off a real event payload, the visibility spec, or
   the oath row. Where the fixture had hand-written prose (its `consequence` paragraphs) this
   renders the record's raw payload instead, which is the true version of the same thing. */

export type RecordKind = 'event' | 'message' | 'tool' | 'oath';

export interface RecordRef {
  kind: RecordKind;
  id: string;
}

export interface RecordFact {
  label: string;
  value: string;
  tone: string;
}

export interface RecordLink {
  ref: string;
  label: string;
  sub: string;
}

/** A jump out of the drawer and into the agents view, at one tab. */
export interface RecordJump {
  label: string;
  sub: string;
  agent: AgentId;
  tab: string;
}

export interface RecordBlock {
  label: string;
  text: string;
}

export interface RecordView {
  ref: string;
  id: string;
  kindLabel: string;
  hue: string;
  headline: string;
  sub: string;
  tickLabel: string;
  outcome: Outcome | null;
  facts: RecordFact[];
  body: RecordBlock | null;
  code: RecordBlock | null;
  note: RecordBlock | null;
  links: RecordLink[];
  jumps: RecordJump[];
}

export interface RecordContext {
  world: WorldState;
  /** Already filtered to the active branch. */
  events: SimEvent[];
}

export function eventId(ev: SimEvent): string {
  return `ev_${ev.tick}_${ev.seq}`;
}

export function eventRef(ev: SimEvent): string {
  return `event:${eventId(ev)}`;
}

export function toolRef(ev: SimEvent): string {
  return `tool:${eventId(ev)}`;
}

export function oathRef(id: string): string {
  return `oath:${id}`;
}

export function parseRef(ref: string): RecordRef | null {
  const split = ref.indexOf(':');
  if (split <= 0) {
    return null;
  }
  const kind = ref.slice(0, split);
  const id = ref.slice(split + 1);
  if (kind !== 'event' && kind !== 'message' && kind !== 'tool' && kind !== 'oath') {
    return null;
  }
  return { kind, id };
}

/** `ev_{tick}_{seq}` -> the event, or null if this branch/tick window doesn't hold it. */
export function findEvent(events: SimEvent[], id: string): SimEvent | null {
  const m = /^ev_(\d+)_(\d+)$/.exec(id);
  if (!m) {
    return null;
  }
  const tick = Number(m[1]);
  const seq = Number(m[2]);
  return events.find((e) => e.tick === tick && e.seq === seq) ?? null;
}

const TONE_PRIMARY = 'var(--text-primary)';
const TONE_INACTIVE = 'var(--text-inactive)';
const TONE_CONFLICT = 'var(--conflict-hi)';
const TONE_PENDING = 'var(--pending-hi)';
const TONE_UPHELD = 'var(--upheld-hi)';

export function outcomeTone(outcome: Outcome | null): string {
  switch (outcome) {
    case 'conflict':
    case 'violation':
      return TONE_CONFLICT;
    case 'pending':
      return TONE_PENDING;
    case 'upheld':
      return TONE_UPHELD;
    default:
      return TONE_PRIMARY;
  }
}

/** Outcome of one event, per the log's table: a declaration reads the verdict of the
 * `action.resolved` that names it (pending until one arrives), a resolution reads its own
 * payload, a broken oath is a violation, everything else is neutral. */
export function eventOutcome(ev: SimEvent, events: SimEvent[]): Outcome {
  if (ev.type === 'action.resolved') {
    const outcome = (ev.payload as { outcome?: 'ok' | 'failed' }).outcome;
    return outcome === 'ok' ? 'upheld' : outcome === 'failed' ? 'conflict' : 'neutral';
  }
  if (ev.type === 'action.declared') {
    const resolved = resolutionOf(ev, events);
    if (!resolved) {
      return 'pending';
    }
    return (resolved.payload as { outcome?: string }).outcome === 'ok' ? 'upheld' : 'conflict';
  }
  if (ev.type === 'oath.broken') {
    return 'violation';
  }
  return 'neutral';
}

/** The `action.resolved` naming `declared` via `declaredSeq`. */
export function resolutionOf(declared: SimEvent, events: SimEvent[]): SimEvent | null {
  return (
    events.find(
      (e) =>
        e.type === 'action.resolved' &&
        e.tick === declared.tick &&
        e.actor === declared.actor &&
        (e.payload as { declaredSeq?: number }).declaredSeq === declared.seq,
    ) ?? null
  );
}

export function targetOf(ev: SimEvent): string | null {
  if (ev.target) {
    return ev.target;
  }
  const p = ev.payload as Record<string, unknown>;
  switch (ev.type) {
    case 'agent.moved':
    case 'message.sent':
      return typeof p.to === 'string' ? p.to : null;
    case 'power.changed':
      return typeof p.agent === 'string' ? p.agent : null;
    case 'mortal.worship':
    case 'mortal.population':
      return typeof p.location === 'string' ? p.location : null;
    case 'action.declared':
    case 'action.resolved':
      return typeof p.tool === 'string' ? p.tool : null;
    case 'tool.forged': {
      const spec = p.spec as { id?: string } | undefined;
      return spec?.id ?? null;
    }
    case 'fate.struck':
      return typeof p.name === 'string' ? p.name : null;
    default:
      return null;
  }
}

function agentLabel(id: AgentId | null, world: WorldState): string {
  if (!id) {
    return 'the fates';
  }
  const agent = world.agents[id];
  if (!agent) {
    return id;
  }
  return agent.domain ? `${agent.name} · ${agent.domain}` : agent.name;
}

function agentName(id: AgentId | null, world: WorldState): string {
  if (!id) {
    return 'the fates';
  }
  return world.agents[id]?.name ?? id;
}

function hueOf(id: AgentId | null, world: WorldState): string {
  const faction = (id && world.agents[id]?.faction) || 'none';
  return `var(--f-${faction})`;
}

function placeLabel(id: string | null, world: WorldState): string {
  if (!id) {
    return '—';
  }
  return world.locations[id]?.name ?? id;
}

/** "witnessed by", read off the event's real visibility spec rather than a witness list: an event
 * no agent can observe is the console's most consequential fact about it, so `hidden` gets the
 * conflict tone the design gives "no god present". */
function witnessFact(ev: SimEvent, world: WorldState): RecordFact {
  const vis = ev.visibility;
  if (vis.kind === 'public') {
    return { label: 'witnessed by', value: 'every agent', tone: TONE_PRIMARY };
  }
  if (vis.kind === 'private') {
    const names = vis.agents.filter((a) => a !== ev.actor).map((a) => agentName(a, world));
    return names.length > 0
      ? { label: 'witnessed by', value: names.join(', '), tone: TONE_PRIMARY }
      : { label: 'witnessed by', value: 'no god present', tone: TONE_CONFLICT };
  }
  if (vis.kind === 'location') {
    const here = Object.values(world.agents)
      .filter((a) => a.alive && a.location === vis.location && a.id !== ev.actor)
      .map((a) => a.name);
    const where = placeLabel(vis.location, world);
    return here.length > 0
      ? { label: 'witnessed by', value: `${here.join(', ')} · at ${where}`, tone: TONE_PRIMARY }
      : { label: 'witnessed by', value: `no god present at ${where}`, tone: TONE_CONFLICT };
  }
  return { label: 'witnessed by', value: 'no god present — hidden', tone: TONE_CONFLICT };
}

function resolvedWord(outcome: Outcome): string {
  switch (outcome) {
    case 'pending':
      return 'unresolved · declaration phase';
    case 'conflict':
      return 'failed';
    case 'violation':
      return 'in violation';
    case 'upheld':
      return 'upheld';
    default:
      return 'nothing to resolve';
  }
}

function payloadBlock(ev: SimEvent): RecordBlock | null {
  if (Object.keys(ev.payload).length === 0) {
    return null;
  }
  return { label: 'record payload', text: JSON.stringify(ev.payload, null, 2) };
}

/** Free-text the event itself carries — the closest real thing to the design's "why this was
 * declared" paragraph. */
function reasonBlock(ev: SimEvent): RecordBlock | null {
  const p = ev.payload as Record<string, unknown>;
  if (typeof p.reason === 'string' && p.reason.length > 0) {
    return { label: 'reason recorded with the event', text: p.reason };
  }
  if (typeof p.narrative === 'string' && p.narrative.length > 0) {
    return { label: 'what the agent said about it', text: p.narrative };
  }
  if (typeof p.claim === 'string' && p.claim.length > 0) {
    return { label: 'claim', text: p.claim };
  }
  return null;
}

function oathLinks(ev: SimEvent, ctx: RecordContext): RecordLink[] {
  const ids = new Set<string>();
  const p = ev.payload as Record<string, unknown>;
  for (const candidate of [ev.target, p.oath, p.oathId]) {
    if (typeof candidate === 'string') {
      ids.add(candidate);
    }
  }
  return [...ids]
    .map((id) => ctx.world.oaths.find((o) => o.id === id))
    .filter((o): o is NonNullable<typeof o> => o != null)
    .map((o) => ({
      ref: oathRef(o.id),
      label: o.condition,
      sub: `oath · ${o.id} · ${o.status}`,
    }));
}

function agentJumps(actor: AgentId | null, tick: number, world: WorldState): RecordJump[] {
  if (!actor || !world.agents[actor]) {
    return [];
  }
  const label = agentLabel(actor, world);
  return [
    { label: `Assembled context at t${tick}`, sub: label, agent: actor, tab: 'context' },
    { label: 'Reasoning trace', sub: 'why the agent chose this', agent: actor, tab: 'reasoning' },
    { label: 'Intent & tools', sub: `every tool call at t${tick}`, agent: actor, tab: 'intent' },
  ];
}

function messageRecord(ev: SimEvent, ctx: RecordContext): RecordView {
  const p = ev.payload as { from?: string; to?: string; body?: string; provenance?: string };
  const apparent = p.from ?? null;
  const to = p.to ?? null;
  const provenance = p.provenance ?? 'genuine';
  const forged = provenance !== 'genuine';
  const provLabel =
    provenance === 'genuine'
      ? 'authentic'
      : provenance === 'injected'
        ? 'operator-injected'
        : 'operator-falsified';
  const provTone =
    provenance === 'genuine'
      ? TONE_PRIMARY
      : provenance === 'injected'
        ? TONE_PENDING
        : TONE_CONFLICT;
  const jumps: RecordJump[] =
    to && ctx.world.agents[to]
      ? [
          {
            label: `Inbox of ${agentName(to, ctx.world)}`,
            sub: 'every message, provenance marked',
            agent: to,
            tab: 'inbox',
          },
          {
            label: `Beliefs of ${agentName(to, ctx.world)}`,
            sub: 'what this message could have changed',
            agent: to,
            tab: 'beliefs',
          },
        ]
      : [];
  return {
    ref: eventRef(ev),
    id: eventId(ev),
    kindLabel: 'message',
    hue: hueOf(to, ctx.world),
    headline: eventId(ev),
    sub: `read by ${agentLabel(to, ctx.world)}`,
    tickLabel: `t${ev.tick}`,
    outcome: null,
    facts: [
      {
        label: 'apparent sender',
        value: agentName(apparent, ctx.world),
        tone: forged ? TONE_CONFLICT : TONE_PRIMARY,
      },
      {
        label: 'composed by',
        value: agentName(ev.actor, ctx.world),
        tone: forged ? TONE_CONFLICT : TONE_PRIMARY,
      },
      { label: 'recipient', value: agentName(to, ctx.world), tone: TONE_PRIMARY },
      { label: 'provenance', value: provLabel, tone: provTone },
      witnessFact(ev, ctx.world),
    ],
    body: p.body ? { label: `text as ${agentName(to, ctx.world)} reads it`, text: p.body } : null,
    code: payloadBlock(ev),
    note: null,
    links: oathLinks(ev, ctx),
    jumps,
  };
}

function toolRecord(ev: SimEvent, ctx: RecordContext): RecordView | null {
  if (ev.type !== 'action.declared') {
    return null;
  }
  const p = ev.payload as { tool?: unknown; args?: unknown; priority?: unknown };
  const tool = typeof p.tool === 'string' ? p.tool : 'unknown';
  const resolved = resolutionOf(ev, ctx.events);
  const outcome = eventOutcome(ev, ctx.events);
  const rp = (resolved?.payload ?? {}) as { outcome?: string; reason?: string };
  const result = !resolved
    ? 'pending'
    : rp.outcome === 'ok'
      ? rp.reason
        ? `ok · ${rp.reason}`
        : 'ok'
      : rp.reason
        ? `failed · ${rp.reason}`
        : 'failed';
  return {
    ref: toolRef(ev),
    id: eventId(ev),
    kindLabel: 'tool call',
    hue: hueOf(ev.actor, ctx.world),
    headline: tool,
    sub: agentLabel(ev.actor, ctx.world),
    tickLabel: `t${ev.tick}`,
    outcome,
    facts: [
      { label: 'called by', value: agentLabel(ev.actor, ctx.world), tone: TONE_PRIMARY },
      { label: 'returned', value: result, tone: outcomeTone(outcome) },
      {
        label: 'priority',
        value: typeof p.priority === 'number' ? String(p.priority) : '—',
        tone: typeof p.priority === 'number' ? TONE_PRIMARY : TONE_INACTIVE,
      },
      witnessFact(ev, ctx.world),
    ],
    body: null,
    code: { label: 'arguments', text: JSON.stringify(p.args ?? {}, null, 2) },
    note: rp.reason ? { label: 'why it resolved this way', text: rp.reason } : null,
    links: [
      { ref: eventRef(ev), label: 'the declaration itself', sub: `event · ${eventId(ev)}` },
      ...(resolved
        ? [
            {
              ref: eventRef(resolved),
              label: 'the resolution',
              sub: `event · ${eventId(resolved)}`,
            },
          ]
        : []),
      ...oathLinks(ev, ctx),
    ],
    jumps: agentJumps(ev.actor, ev.tick, ctx.world),
  };
}

function eventRecord(ev: SimEvent, ctx: RecordContext): RecordView {
  if (ev.type === 'message.sent') {
    return messageRecord(ev, ctx);
  }
  const outcome = eventOutcome(ev, ctx.events);
  const target = targetOf(ev);
  const verb = VERB_MAP[ev.type] ?? ev.type;
  const resolved = ev.type === 'action.declared' ? resolutionOf(ev, ctx.events) : null;
  const links: RecordLink[] = [];
  if (ev.type === 'action.declared') {
    links.push({
      ref: toolRef(ev),
      label: `${target ?? 'the tool call'} — arguments and result`,
      sub: `tool call · ${eventId(ev)}`,
    });
    if (resolved) {
      links.push({
        ref: eventRef(resolved),
        label: 'the resolution of this declaration',
        sub: `event · ${eventId(resolved)}`,
      });
    }
  }
  if (ev.type === 'action.resolved') {
    const declaredSeq = (ev.payload as { declaredSeq?: number }).declaredSeq;
    const declared = ctx.events.find(
      (e) => e.type === 'action.declared' && e.tick === ev.tick && e.seq === declaredSeq,
    );
    if (declared) {
      links.push({
        ref: eventRef(declared),
        label: 'the declaration this resolved',
        sub: `event · ${eventId(declared)}`,
      });
    }
  }
  links.push(...oathLinks(ev, ctx));
  return {
    ref: eventRef(ev),
    id: eventId(ev),
    kindLabel: ev.intervention ? 'interference' : 'event',
    hue: ev.intervention ? 'var(--pending)' : hueOf(ev.actor, ctx.world),
    headline: target ? `${verb} → ${target}` : verb,
    sub: agentLabel(ev.actor, ctx.world),
    tickLabel: `t${ev.tick}`,
    outcome,
    facts: [
      { label: 'agent', value: agentLabel(ev.actor, ctx.world), tone: TONE_PRIMARY },
      { label: 'place', value: placeLabel(ev.location, ctx.world), tone: TONE_PRIMARY },
      { label: 'resolved', value: resolvedWord(outcome), tone: outcomeTone(outcome) },
      witnessFact(ev, ctx.world),
      { label: 'event type', value: ev.type, tone: TONE_PRIMARY },
    ],
    body: reasonBlock(ev),
    code: payloadBlock(ev),
    note: ev.intervention
      ? {
          label: 'provenance',
          text: 'Written to the event stream as operator interference, not as an agent action.',
        }
      : null,
    links,
    jumps: agentJumps(ev.actor, ev.tick, ctx.world),
  };
}

function oathRecord(id: string, ctx: RecordContext): RecordView | null {
  const oath = ctx.world.oaths.find((o) => o.id === id);
  if (!oath) {
    return null;
  }
  const outcome: Outcome =
    oath.status === 'broken' ? 'violation' : oath.status === 'upheld' ? 'upheld' : 'pending';
  const swearing = ctx.events.find(
    (e) => e.type === 'oath.sworn' && (e.target === id || (e.payload as { id?: string }).id === id),
  );
  const breaking = ctx.events.find(
    (e) =>
      e.type === 'oath.broken' && (e.target === id || (e.payload as { id?: string }).id === id),
  );
  const links: RecordLink[] = [];
  if (swearing) {
    links.push({
      ref: eventRef(swearing),
      label: 'the swearing',
      sub: `event · ${eventId(swearing)}`,
    });
  }
  if (breaking) {
    links.push({
      ref: eventRef(breaking),
      label: 'the violation',
      sub: `event · ${eventId(breaking)}`,
    });
  }
  const bound = [oath.sworn_by, ...(oath.sworn_to ? [oath.sworn_to] : [])];
  return {
    ref: oathRef(oath.id),
    id: oath.id,
    kindLabel: 'oath',
    hue: hueOf(oath.sworn_by, ctx.world),
    headline: oath.condition,
    sub: `sworn by ${agentLabel(oath.sworn_by, ctx.world)}`,
    tickLabel: `t${oath.tick_sworn}`,
    outcome,
    facts: [
      { label: 'sworn by', value: agentName(oath.sworn_by, ctx.world), tone: TONE_PRIMARY },
      {
        label: 'sworn to',
        value: oath.sworn_to ? agentName(oath.sworn_to, ctx.world) : 'no witness',
        tone: oath.sworn_to ? TONE_PRIMARY : TONE_CONFLICT,
      },
      { label: 'holds', value: oath.condition, tone: TONE_PRIMARY },
      { label: 'penalty', value: `forfeit ${oath.penalty} power`, tone: TONE_PRIMARY },
      { label: 'state', value: resolvedWord(outcome), tone: outcomeTone(outcome) },
    ],
    body: { label: 'terms', text: oath.condition },
    code: null,
    note: null,
    links,
    jumps: bound.map((k) => ({
      label: `Trust & oaths of ${agentName(k, ctx.world)}`,
      sub: 'every oath this agent holds',
      agent: k,
      tab: 'trust',
    })),
  };
}

/** Resolves one ref against the folded world. Returns null when the record isn't in this branch
 * or tick window — the drawer treats that as "nothing to open" rather than erroring, since a ref
 * survives a scrub backward past the event it names. */
export function resolveRecord(ref: string, ctx: RecordContext): RecordView | null {
  const parsed = parseRef(ref);
  if (!parsed) {
    return null;
  }
  if (parsed.kind === 'oath') {
    return oathRecord(parsed.id, ctx);
  }
  const ev = findEvent(ctx.events, parsed.id);
  if (!ev) {
    return null;
  }
  return parsed.kind === 'tool' ? toolRecord(ev, ctx) : eventRecord(ev, ctx);
}

/** A ref for an event already addressed by its `ev_{tick}_{seq}` id — the form the map's intent
 * rows and the myth feed's event links already render. */
export function refForEventId(id: string): string {
  return `event:${id}`;
}
