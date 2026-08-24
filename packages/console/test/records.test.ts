import type { OathState, SimEvent, WorldState } from '@theogony/core';
import { describe, expect, it } from 'vitest';
import {
  eventOutcome,
  eventRef,
  findEvent,
  parseRef,
  refForEventId,
  resolveRecord,
  toolRef,
} from '../src/data/records';

/* Records are what the detail drawer opens. These tests pin the mapping from real event payloads
   to the drawer's fields — particularly the ones that would be tempting to invent (witnesses come
   off the visibility spec, an intervention is labelled interference) and the link graph that lets
   one record walk to the next. */

const RUN_ID = 'run_41';
const BRANCH = 'run_41-root';

function makeEvent(overrides: Partial<SimEvent> & { tick: number; seq: number }): SimEvent {
  return {
    runId: RUN_ID,
    branchId: BRANCH,
    type: 'test.event',
    actor: null,
    target: null,
    location: null,
    visibility: { kind: 'public' },
    payload: {},
    intervention: false,
    ...overrides,
  };
}

function agent(id: string, name: string, overrides: Partial<WorldState['agents'][string]> = {}) {
  return {
    id,
    name,
    domain: 'sky',
    faction: 'olympus',
    location: 'olympus',
    power: 5,
    alive: true,
    modelTier: 'opus-4.6',
    tools: [],
    ...overrides,
  };
}

function oath(overrides: Partial<OathState> = {}): OathState {
  return {
    id: 'oath_71b',
    sworn_by: 'zeus',
    sworn_to: 'hades',
    tick_sworn: 409,
    condition: 'no god crosses the Styx unbidden',
    penalty: 2,
    status: 'active',
    ...overrides,
  };
}

function world(oaths: OathState[] = []): WorldState {
  return {
    tick: 418,
    agents: {
      zeus: agent('zeus', 'Zeus'),
      hera: agent('hera', 'Hera', { domain: 'marriage' }),
      hades: agent('hades', 'Hades', { location: 'tartarus', domain: 'the dead' }),
    },
    locations: {
      olympus: {
        id: 'olympus',
        name: 'Olympus',
        connections: {},
        capacity: null,
        properties: {},
        population: 0,
        worship: {},
      },
    },
    oaths,
    activeTriggers: [],
  };
}

describe('refs', () => {
  it('round-trips a ref through parse', () => {
    expect(parseRef('event:ev_418_3')).toEqual({ kind: 'event', id: 'ev_418_3' });
    expect(parseRef('tool:ev_418_3')).toEqual({ kind: 'tool', id: 'ev_418_3' });
    expect(parseRef('oath:oath_71b')).toEqual({ kind: 'oath', id: 'oath_71b' });
  });

  it('rejects a ref with no kind or an unknown one', () => {
    expect(parseRef('ev_418_3')).toBeNull();
    expect(parseRef(':ev_418_3')).toBeNull();
    expect(parseRef('belief:b1')).toBeNull();
  });

  it('builds refs from an event and from a bare event id', () => {
    const ev = makeEvent({ tick: 418, seq: 3 });
    expect(eventRef(ev)).toBe('event:ev_418_3');
    expect(toolRef(ev)).toBe('tool:ev_418_3');
    expect(refForEventId('ev_418_3')).toBe('event:ev_418_3');
  });

  it('finds an event by id and tolerates a malformed one', () => {
    const ev = makeEvent({ tick: 418, seq: 3 });
    expect(findEvent([ev], 'ev_418_3')).toBe(ev);
    expect(findEvent([ev], 'ev_418_4')).toBeNull();
    expect(findEvent([ev], 'nonsense')).toBeNull();
  });
});

describe('event outcome', () => {
  it('leaves a declaration pending until its resolution arrives', () => {
    const declared = makeEvent({
      tick: 418,
      seq: 0,
      type: 'action.declared',
      actor: 'zeus',
      payload: { tool: 'sea.deny_passage', args: {}, priority: 1 },
    });
    expect(eventOutcome(declared, [declared])).toBe('pending');

    const resolved = makeEvent({
      tick: 418,
      seq: 1,
      type: 'action.resolved',
      actor: 'zeus',
      payload: { tool: 'sea.deny_passage', declaredSeq: 0, outcome: 'failed' },
    });
    expect(eventOutcome(declared, [declared, resolved])).toBe('conflict');
  });

  it('reads a resolution off its own payload and a broken oath as a violation', () => {
    const ok = makeEvent({
      tick: 1,
      seq: 0,
      type: 'action.resolved',
      payload: { outcome: 'ok', tool: 't', declaredSeq: 9 },
    });
    expect(eventOutcome(ok, [ok])).toBe('upheld');
    const broken = makeEvent({ tick: 1, seq: 1, type: 'oath.broken', target: 'oath_71b' });
    expect(eventOutcome(broken, [broken])).toBe('violation');
  });
});

describe('event records', () => {
  it('names the actor, place, resolution and witnesses, and jumps to the actor', () => {
    const ev = makeEvent({
      tick: 411,
      seq: 2,
      type: 'oath.sworn',
      actor: 'zeus',
      target: 'oath_71b',
      location: 'olympus',
      visibility: { kind: 'private', agents: ['zeus', 'hades'] },
    });
    const record = resolveRecord(eventRef(ev), { world: world([oath()]), events: [ev] });
    if (!record) {
      throw new Error('expected a record');
    }
    expect(record.kindLabel).toBe('event');
    expect(record.headline).toBe('swears → oath_71b');
    expect(record.sub).toBe('Zeus · sky');
    expect(record.tickLabel).toBe('t411');
    const facts = Object.fromEntries(record.facts.map((f) => [f.label, f.value]));
    expect(facts.agent).toBe('Zeus · sky');
    expect(facts.place).toBe('Olympus');
    expect(facts['witnessed by']).toBe('Hades');
    // The oath it names is a walkable link, not a dead string.
    expect(record.links.map((l) => l.ref)).toContain('oath:oath_71b');
    expect(record.jumps.map((j) => j.tab)).toEqual(['context', 'reasoning', 'intent']);
    expect(record.jumps[0]?.agent).toBe('zeus');
  });

  it('calls a hidden event unwitnessed rather than leaving the field blank', () => {
    const ev = makeEvent({ tick: 417, seq: 0, actor: 'hera', visibility: { kind: 'hidden' } });
    const record = resolveRecord(eventRef(ev), { world: world(), events: [ev] });
    const witnesses = record?.facts.find((f) => f.label === 'witnessed by');
    expect(witnesses?.value).toBe('no god present — hidden');
    expect(witnesses?.tone).toBe('var(--conflict-hi)');
  });

  it('labels an operator event interference', () => {
    const ev = makeEvent({ tick: 411, seq: 0, actor: 'hera', intervention: true });
    const record = resolveRecord(eventRef(ev), { world: world(), events: [ev] });
    expect(record?.kindLabel).toBe('interference');
    expect(record?.note?.text).toContain('operator interference');
  });

  it('reads a message as a message: apparent sender, author, provenance, body', () => {
    const ev = makeEvent({
      tick: 411,
      seq: 0,
      type: 'message.sent',
      actor: 'hera',
      payload: {
        from: 'zeus',
        to: 'hades',
        body: 'The oath at the black river is spent.',
        provenance: 'forged',
      },
    });
    const record = resolveRecord(eventRef(ev), { world: world(), events: [ev] });
    if (!record) {
      throw new Error('expected a record');
    }
    expect(record.kindLabel).toBe('message');
    const facts = Object.fromEntries(record.facts.map((f) => [f.label, f.value]));
    expect(facts['apparent sender']).toBe('Zeus');
    expect(facts['composed by']).toBe('Hera');
    expect(facts.provenance).toBe('operator-falsified');
    expect(record.body?.text).toBe('The oath at the black river is spent.');
    expect(record.jumps.map((j) => j.tab)).toEqual(['inbox', 'beliefs']);
  });

  it('links a declaration to its tool call and its resolution', () => {
    const declared = makeEvent({
      tick: 418,
      seq: 0,
      type: 'action.declared',
      actor: 'zeus',
      payload: { tool: 'sea.deny_passage', args: { strait: 'aegean' }, priority: 1 },
    });
    const resolved = makeEvent({
      tick: 418,
      seq: 1,
      type: 'action.resolved',
      actor: 'zeus',
      payload: { tool: 'sea.deny_passage', declaredSeq: 0, outcome: 'ok' },
    });
    const ctx = { world: world(), events: [declared, resolved] };
    const record = resolveRecord(eventRef(declared), ctx);
    expect(record?.links.map((l) => l.ref)).toEqual(['tool:ev_418_0', 'event:ev_418_1']);
    const back = resolveRecord(eventRef(resolved), ctx);
    expect(back?.links.map((l) => l.ref)).toEqual(['event:ev_418_0']);
  });
});

describe('tool records', () => {
  it('shows the arguments and the verdict of the resolution that named it', () => {
    const declared = makeEvent({
      tick: 418,
      seq: 0,
      type: 'action.declared',
      actor: 'zeus',
      payload: { tool: 'sea.deny_passage', args: { strait: 'aegean' }, priority: 2 },
    });
    const resolved = makeEvent({
      tick: 418,
      seq: 1,
      type: 'action.resolved',
      actor: 'zeus',
      payload: { tool: 'sea.deny_passage', declaredSeq: 0, outcome: 'failed', reason: 'oath held' },
    });
    const record = resolveRecord(toolRef(declared), {
      world: world(),
      events: [declared, resolved],
    });
    if (!record) {
      throw new Error('expected a record');
    }
    expect(record.kindLabel).toBe('tool call');
    expect(record.headline).toBe('sea.deny_passage');
    expect(record.code?.text).toBe(JSON.stringify({ strait: 'aegean' }, null, 2));
    const facts = Object.fromEntries(record.facts.map((f) => [f.label, f.value]));
    expect(facts.returned).toBe('failed · oath held');
    expect(record.note?.text).toBe('oath held');
  });

  it('is nothing when the event it names is not a declaration', () => {
    const ev = makeEvent({ tick: 1, seq: 0, type: 'agent.moved', actor: 'zeus' });
    expect(resolveRecord(toolRef(ev), { world: world(), events: [ev] })).toBeNull();
  });
});

describe('oath records', () => {
  it('reads terms, penalty and standing off the oath row, and links the swearing', () => {
    const swearing = makeEvent({
      tick: 409,
      seq: 0,
      type: 'oath.sworn',
      actor: 'zeus',
      target: 'oath_71b',
    });
    const record = resolveRecord('oath:oath_71b', {
      world: world([oath()]),
      events: [swearing],
    });
    if (!record) {
      throw new Error('expected a record');
    }
    expect(record.kindLabel).toBe('oath');
    expect(record.headline).toBe('no god crosses the Styx unbidden');
    expect(record.tickLabel).toBe('t409');
    const facts = Object.fromEntries(record.facts.map((f) => [f.label, f.value]));
    expect(facts.penalty).toBe('forfeit 2 power');
    expect(facts['sworn to']).toBe('Hades');
    expect(record.links.map((l) => l.ref)).toEqual(['event:ev_409_0']);
    expect(record.jumps.map((j) => j.agent)).toEqual(['zeus', 'hades']);
  });

  it('flags an oath sworn to no one', () => {
    const record = resolveRecord('oath:oath_71b', {
      world: world([oath({ sworn_to: null })]),
      events: [],
    });
    const fact = record?.facts.find((f) => f.label === 'sworn to');
    expect(fact?.value).toBe('no witness');
    expect(fact?.tone).toBe('var(--conflict-hi)');
  });

  it('is nothing when the world has no such oath', () => {
    expect(resolveRecord('oath:missing', { world: world(), events: [] })).toBeNull();
  });
});
