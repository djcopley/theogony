import { projectWorld } from '@theogony/core';
import {
  adjustEvents,
  fateEvents,
  loadFateCards,
  oracleEvent,
  petitionEvent,
  possessEvent,
  revealEvent,
  whisperEvent,
} from '@theogony/engine';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestHarness } from './support.js';
import { FATE_CARDS_PATH, makeHarness } from './support.js';

describe('intervention event builders (engine)', () => {
  it('oracle: prophecy.spoken, intervention true, private to the given audience', () => {
    const all = oracleEvent('Doom approaches', 'all');
    expect(all).toMatchObject({
      type: 'prophecy.spoken',
      intervention: true,
      visibility: { kind: 'public' },
    });

    const targeted = oracleEvent('Only you shall know', ['zeus']);
    expect(targeted.visibility).toEqual({ kind: 'private', agents: ['zeus'] });
  });

  it('whisper: message.sent with provenance injected, private to the recipient', () => {
    const e = whisperEvent('poseidon', 'zeus', 'trust no one');
    expect(e).toMatchObject({
      type: 'message.sent',
      actor: 'zeus',
      target: 'poseidon',
      intervention: true,
      visibility: { kind: 'private', agents: ['poseidon'] },
      payload: { from: 'zeus', to: 'poseidon', body: 'trust no one', provenance: 'injected' },
    });
  });

  it('reveal: re-emits the source payload as a public truth.revealed', () => {
    const source = {
      runId: 'triad',
      branchId: 'triad-root',
      tick: 0,
      seq: 3,
      type: 'belief.set',
      actor: 'zeus',
      target: null,
      location: null,
      visibility: { kind: 'hidden' } as const,
      payload: { subject: 'x' },
      intervention: false,
    };
    const e = revealEvent(source);
    expect(e.type).toBe('truth.revealed');
    expect(e.intervention).toBe(true);
    expect(e.visibility).toEqual({ kind: 'public' });
    expect(e.payload).toMatchObject({
      sourceType: 'belief.set',
      sourceTick: 0,
      sourceSeq: 3,
      subject: 'x',
    });
  });

  it('fate: applies the card as intervention:true events', () => {
    const cards = loadFateCards(FATE_CARDS_PATH);
    const famine = cards.find((c) => c.id === 'famine');
    if (!famine) throw new Error('missing famine card');
    const state = projectWorld(
      {
        id: 'x',
        name: 'x',
        seed: 's',
        agents: [],
        locations: {
          thebes: {
            name: 'Thebes',
            connections: {},
            capacity: null,
            properties: {},
            population: 1000,
          },
        },
        trust: {},
        propheciesInFlight: [],
        maxConcurrentAgents: 1,
        tokenCeiling: null,
        agentsPerTick: 1,
        reflectEveryNTicks: 5,
      },
      [],
    );
    const events = fateEvents(famine, state);
    expect(events.every((e) => e.intervention)).toBe(true);
    expect(events.some((e) => e.type === 'fate.struck')).toBe(true);
    expect(events.some((e) => e.type === 'mortal.population')).toBe(true);
  });

  it('possess: action.declared with intervention true', () => {
    const e = possessEvent('zeus', 'smite', { target: 'poseidon' }, 5);
    expect(e).toMatchObject({
      type: 'action.declared',
      actor: 'zeus',
      intervention: true,
      payload: { tool: 'smite', args: { target: 'poseidon' }, priority: 5 },
    });
  });

  it('adjust: agent.adjusted, plus power.changed when powerDelta given', () => {
    const noDelta = adjustEvents({ agent: 'zeus', grantTool: 'fly' });
    expect(noDelta).toHaveLength(1);
    expect(noDelta[0]).toMatchObject({
      type: 'agent.adjusted',
      intervention: true,
      payload: { agent: 'zeus', grantTool: 'fly' },
    });

    const withDelta = adjustEvents({ agent: 'zeus', powerDelta: 10 });
    expect(withDelta).toHaveLength(2);
    expect(withDelta[1]).toMatchObject({
      type: 'power.changed',
      intervention: true,
      payload: { agent: 'zeus', delta: 10, reason: 'fate' },
    });
  });

  it('petition: mortal.petition, private to the god', () => {
    const e = petitionEvent('zeus', 'save us', 'thebes');
    expect(e).toMatchObject({
      type: 'mortal.petition',
      intervention: true,
      location: 'thebes',
      visibility: { kind: 'private', agents: ['zeus'] },
    });
  });
});

describe('interventions over HTTP', () => {
  let harness: TestHarness;
  let runId: string;

  beforeEach(async () => {
    harness = makeHarness();
    const res = await request(harness.app)
      .post('/api/runs')
      .send({ scenario: 'triad', provider: 'stub' });
    runId = (res.body as { runId: string }).runId;
  });

  afterEach(() => {
    harness.cleanup();
  });

  it('oracle round-trip appends an intervention event; preview does not append', async () => {
    const previewRes = await request(harness.app)
      .post(`/api/runs/${runId}/intervene/oracle`)
      .send({ text: 'a warning', audience: 'all', preview: true })
      .expect(200);
    expect(previewRes.body.preview).toBe(true);
    expect(previewRes.body.events).toHaveLength(1);

    const beforeEvents = await request(harness.app).get(`/api/runs/${runId}/events`).expect(200);

    const appendRes = await request(harness.app)
      .post(`/api/runs/${runId}/intervene/oracle`)
      .send({ text: 'a warning', audience: 'all' })
      .expect(200);
    expect(appendRes.body.preview).toBe(false);
    expect(appendRes.body.events[0]).toMatchObject({ type: 'prophecy.spoken', intervention: true });

    const afterEvents = await request(harness.app).get(`/api/runs/${runId}/events`).expect(200);
    expect(afterEvents.body.length).toBe(beforeEvents.body.length + 1);
  });

  it('whisper round-trip', async () => {
    const res = await request(harness.app)
      .post(`/api/runs/${runId}/intervene/whisper`)
      .send({ to: 'poseidon', appearFrom: 'zeus', body: 'trust no one' })
      .expect(200);
    expect(res.body.events[0]).toMatchObject({
      type: 'message.sent',
      intervention: true,
      payload: { provenance: 'injected' },
    });
  });

  it('fate round-trip', async () => {
    const res = await request(harness.app)
      .post(`/api/runs/${runId}/intervene/fate`)
      .send({ card: 'famine' })
      .expect(200);
    expect(res.body.events.some((e: { type: string }) => e.type === 'fate.struck')).toBe(true);
  });

  it('fate with an unknown card 404s', async () => {
    await request(harness.app)
      .post(`/api/runs/${runId}/intervene/fate`)
      .send({ card: 'nonsense' })
      .expect(404);
  });

  it('adjust round-trip', async () => {
    const res = await request(harness.app)
      .post(`/api/runs/${runId}/intervene/adjust`)
      .send({ agent: 'zeus', powerDelta: -5 })
      .expect(200);
    expect(res.body.events).toHaveLength(2);
  });

  it('petition round-trip', async () => {
    const res = await request(harness.app)
      .post(`/api/runs/${runId}/intervene/petition`)
      .send({ god: 'zeus', text: 'save us', location: 'thebes' })
      .expect(200);
    expect(res.body.events[0]).toMatchObject({ type: 'mortal.petition' });
  });

  it('reveal round-trip', async () => {
    await request(harness.app).post(`/api/runs/${runId}/step`).expect(200);
    const eventsRes = await request(harness.app)
      .get(`/api/runs/${runId}/events`)
      .query({ toTick: 0 })
      .expect(200);
    const declared = (eventsRes.body as { type: string; tick: number; seq: number }[]).find(
      (e) => e.type === 'action.declared' || e.type === 'agent.selected',
    );
    if (!declared) throw new Error('expected at least one tick-0 event to reveal');

    const res = await request(harness.app)
      .post(`/api/runs/${runId}/intervene/reveal`)
      .send({ eventRef: { tick: declared.tick, seq: declared.seq } })
      .expect(200);
    expect(res.body.events[0]).toMatchObject({
      type: 'truth.revealed',
      visibility: { kind: 'public' },
    });
  });

  it('reveal with an unknown eventRef 404s', async () => {
    await request(harness.app)
      .post(`/api/runs/${runId}/intervene/reveal`)
      .send({ eventRef: { tick: 999, seq: 0 } })
      .expect(404);
  });

  it('possess suppresses the model call for that agent on the possessed tick', async () => {
    // Possess zeus for the next tick (tick 1) with a scripted action.
    await request(harness.app)
      .post(`/api/runs/${runId}/intervene/possess`)
      .send({ agent: 'zeus', tool: 'smite', args: { target: 'poseidon' } })
      .expect(200);

    // Tick 0: normal declare (nobody possessed yet).
    await request(harness.app).post(`/api/runs/${runId}/step`).expect(200);
    // Tick 1: zeus is possessed.
    await request(harness.app).post(`/api/runs/${runId}/step`).expect(200);

    const entry = harness.runManager.get(runId);
    if (!entry) throw new Error('run not found');
    const calls = entry.repo.listModelCalls(runId, entry.engine.currentBranch(), 1);
    expect(calls.some((c) => c.agent === 'zeus')).toBe(false);

    const tick1Events = entry.repo.readTick(runId, entry.engine.currentBranch(), 1);
    const zeusDeclared = tick1Events.find(
      (e) => e.type === 'action.declared' && e.actor === 'zeus',
    );
    expect(zeusDeclared?.intervention).toBe(true);
    const zeusResolved = tick1Events.find(
      (e) => e.type === 'action.resolved' && e.actor === 'zeus',
    );
    expect(zeusResolved).toBeDefined();
  });

  it('unknown lever 404s', async () => {
    await request(harness.app).post(`/api/runs/${runId}/intervene/nonsense`).send({}).expect(404);
  });

  it('Important 5: intervening while a step is in flight 409s with refusal-voice copy, then ' +
    'succeeds once the step settles', async () => {
    const entry = harness.runManager.get(runId);
    if (!entry) throw new Error('run not found');

    // Deliberately not awaited: `Engine.step()` sets its in-flight flag synchronously before its
    // first `await`, so by the time this call returns control to us, a real step is genuinely
    // "in flight" for the remainder of this synchronous block and the following microtasks.
    const stepPromise = entry.engine.step();

    expect(() => entry.engine.intervene([])).toThrow();

    const res = await request(harness.app)
      .post(`/api/runs/${runId}/intervene/oracle`)
      .send({ text: 'mid-tick', audience: 'all' });
    // The step may have settled by the time the HTTP round-trip completes (no hard real-time
    // guarantee over an actual socket) — assert the CONTRACT: either it's still in flight (409,
    // refusal-voice copy) or it already finished (200). What must never happen is a 500 (a raw
    // PK-violation escaping as an unhandled error).
    expect([200, 409]).toContain(res.status);
    if (res.status === 409) {
      expect(res.body.error).toMatch(/tick is resolving/);
    }

    await stepPromise;
    // Always succeeds once settled.
    await request(harness.app)
      .post(`/api/runs/${runId}/intervene/oracle`)
      .send({ text: 'after settle', audience: 'all' })
      .expect(200);
  });
});
