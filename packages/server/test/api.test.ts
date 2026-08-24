import { readdirSync } from 'node:fs';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { TestHarness } from './support.js';
import { makeHarness } from './support.js';

describe('HTTP API', () => {
  let harness: TestHarness;

  beforeEach(() => {
    harness = makeHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  it('create-run -> step x3 -> events/status/projection round-trips; context returns the verbatim prompt; fork + branch switch; unknown run 404s', async () => {
    const { app } = harness;

    const createRes = await request(app)
      .post('/api/runs')
      .send({ scenario: 'triad', provider: 'stub' })
      .expect(201);
    const { runId, branch } = createRes.body as { runId: string; branch: string };
    expect(runId).toBe('triad');
    expect(branch).toBeTruthy();

    for (let i = 0; i < 3; i++) {
      const stepRes = await request(app).post(`/api/runs/${runId}/step`).expect(200);
      expect(stepRes.body.phase).toBe('narrated');
    }

    const statusRes = await request(app).get(`/api/runs/${runId}/status`).expect(200);
    expect(statusRes.body).toMatchObject({ tick: 2, phase: 'narrated', runStatus: 'active' });
    expect(statusRes.body.tokens).toMatchObject({});
    expect(typeof statusRes.body.tokens.total).toBe('number');

    const eventsRes = await request(app)
      .get(`/api/runs/${runId}/events`)
      .query({ branch, fromTick: 0, toTick: 2 })
      .expect(200);
    expect(Array.isArray(eventsRes.body)).toBe(true);
    expect(eventsRes.body.length).toBeGreaterThan(0);
    expect(eventsRes.body.some((e: { type: string }) => e.type === 'agent.selected')).toBe(true);

    const worldRes = await request(app)
      .get(`/api/runs/${runId}/projection/world`)
      .query({ branch, tick: 2 })
      .expect(200);
    expect(worldRes.body.agents.zeus).toBeDefined();

    await request(app).get(`/api/runs/${runId}/projection/nonsense`).expect(404);

    // Context endpoint: every agent gets declared at tick 0 (agentsPerTick=3, 3 agents in triad),
    // so zeus has a recorded prompt/response for tick 0.
    const contextRes = await request(app)
      .get(`/api/runs/${runId}/agents/zeus/context`)
      .query({ branch, tick: 0 })
      .expect(200);
    expect(typeof contextRes.body.prompt).toBe('string');
    expect(contextRes.body.prompt.length).toBeGreaterThan(0);
    expect(contextRes.body.modelCall).not.toBeNull();
    expect(contextRes.body.modelCall.agent).toBe('zeus');

    await request(app)
      .get(`/api/runs/${runId}/agents/nobody/context`)
      .query({ tick: 0 })
      .expect(404);

    const branchesRes = await request(app).get(`/api/runs/${runId}/branches`).expect(200);
    expect(branchesRes.body).toHaveLength(1);

    const forkRes = await request(app)
      .post(`/api/runs/${runId}/fork`)
      .send({ atTick: 1, name: 'alt' })
      .expect(201);
    const { branchId } = forkRes.body as { branchId: string };
    expect(branchId).toBeTruthy();

    const switchRes = await request(app)
      .post(`/api/runs/${runId}/branch`)
      .send({ branch: branchId })
      .expect(200);
    expect(switchRes.body.tick).toBe(0); // forked branch resumes from its own persisted phase

    await request(app).post('/api/runs/no-such-run/step').expect(404);
    await request(app).get('/api/runs/no-such-run/status').expect(404);
  });

  it('GET /api/runs lists created runs; GET /api/scenarios and /api/fate-cards serve content', async () => {
    const { app } = harness;
    await request(app).post('/api/runs').send({ scenario: 'triad', provider: 'stub' }).expect(201);

    const runsRes = await request(app).get('/api/runs').expect(200);
    expect(runsRes.body).toEqual([{ runId: 'triad', scenarioId: 'triad', status: 'active' }]);

    const scenariosRes = await request(app).get('/api/scenarios').expect(200);
    expect(scenariosRes.body).toContainEqual(
      expect.objectContaining({ id: 'triad', name: 'The Triad', agentCount: 3 }),
    );

    const scenarioRes = await request(app).get('/api/runs/triad/scenario').expect(200);
    expect(scenarioRes.body).toMatchObject({ id: 'triad', name: 'The Triad' });
    expect(Array.isArray(scenarioRes.body.agents)).toBe(true);
    expect(scenarioRes.body.agents).toHaveLength(3);

    await request(app).get('/api/runs/no-such-run/scenario').expect(404);

    const fateRes = await request(app).get('/api/fate-cards').expect(200);
    expect(Array.isArray(fateRes.body)).toBe(true);
    expect(fateRes.body.length).toBeGreaterThan(0);
  });

  it('PATCH /api/runs/:id raises the token ceiling, which the run then reads live', async () => {
    const { app } = harness;
    const createRes = await request(app)
      .post('/api/runs')
      .send({ scenario: 'triad', provider: 'stub', tokenCeiling: 1 })
      .expect(201);
    const { runId } = createRes.body as { runId: string };

    // The ceiling of 1 is exhausted immediately, so the very first step pauses the run.
    const stepRes = await request(app).post(`/api/runs/${runId}/step`).expect(200);
    expect(stepRes.body.runStatus).toBe('paused');
    expect(stepRes.body.stalledCause).toBe('cost-ceiling');

    const patchRes = await request(app)
      .patch(`/api/runs/${runId}`)
      .send({ tokenCeiling: 1_000_000 })
      .expect(200);
    expect(patchRes.body.tick).toBeDefined();

    const scenarioRes = await request(app).get(`/api/runs/${runId}/scenario`).expect(200);
    expect(scenarioRes.body.tokenCeiling).toBe(1_000_000);

    // The run's own status reflects the raised ceiling without needing a restart.
    const afterStep = await request(app).post(`/api/runs/${runId}/step`).expect(200);
    expect(afterStep.body.runStatus).not.toBe('paused');

    await request(app).patch('/api/runs/no-such-run').send({ tokenCeiling: 5 }).expect(404);
  });

  it('Critical 1: GET /api/runs/:id/events for a forked branch re-stamps stitched pre-fork ' +
    "events with the fork's own branchId, so a console consumer that filters by branchId sees " +
    'continuous history', async () => {
    const { app } = harness;
    const createRes = await request(app)
      .post('/api/runs')
      .send({ scenario: 'triad', provider: 'stub' })
      .expect(201);
    const { runId, branch: rootBranch } = createRes.body as { runId: string; branch: string };

    // Run the root branch to tick 2 (ticks 0, 1, 2).
    for (let i = 0; i < 3; i++) {
      await request(app).post(`/api/runs/${runId}/step`).expect(200);
    }

    const forkRes = await request(app)
      .post(`/api/runs/${runId}/fork`)
      .send({ atTick: 1, name: 'lineage' })
      .expect(201);
    const { branchId: forkBranch } = forkRes.body as { branchId: string };
    expect(forkBranch).not.toBe(rootBranch);

    await request(app).post(`/api/runs/${runId}/branch`).send({ branch: forkBranch }).expect(200);

    // Per fork-equivalence.test.ts's doc comment: a freshly forked branch has no tick_state of
    // its own, so step() must be called the same number of times as a from-scratch run to reach
    // the same tick — ticks below the fork point are fast no-ops through the parent chain, only
    // tick 1 (the fork point) and beyond do real, independently-resolved work.
    for (let i = 0; i < 3; i++) {
      await request(app).post(`/api/runs/${runId}/step`).expect(200);
    }

    const eventsRes = await request(app)
      .get(`/api/runs/${runId}/events`)
      .query({ branch: forkBranch })
      .expect(200);
    const events = eventsRes.body as { tick: number; branchId: string; type: string }[];

    // Pre-fork history (tick 0) must be present...
    expect(events.some((e) => e.tick === 0)).toBe(true);
    // ...and every event returned for this branch-filtered read — pre-fork AND post-fork —
    // carries the FORK's branchId, never the root's. This is the exact bug: `Repository
    // .readBranch` stitches pre-fork rows in under their ORIGINAL (root) branch id, and every
    // console consumer filters `e.branchId === selectedBranch`, so without the server-boundary
    // re-stamp the pre-fork events would silently vanish from this branch-filtered view.
    expect(events.every((e) => e.branchId === forkBranch)).toBe(true);
    expect(events.some((e) => e.branchId === rootBranch)).toBe(false);

    // Projections over this exact server-shaped payload produce continuous state (not a fold
    // that starts mid-story from an empty tick-0): zeus was already selected/declared before the
    // fork, so an events[] that silently dropped pre-fork rows would leave world power/positions
    // at their scenario-initial values instead of reflecting ticks 0 and 1.
    expect(events.some((e) => e.type === 'agent.selected' && e.tick === 0)).toBe(true);
    expect(events.some((e) => e.type === 'tick.phase' && e.tick === 2)).toBe(true);

    // The root branch's own read is unaffected — still stamped with the root's own id.
    const rootEventsRes = await request(app)
      .get(`/api/runs/${runId}/events`)
      .query({ branch: rootBranch })
      .expect(200);
    const rootEvents = rootEventsRes.body as { branchId: string }[];
    expect(rootEvents.every((e) => e.branchId === rootBranch)).toBe(true);
  });

  it('Important 4: path-traversal attempts in :id/:agent/?branch 400 rather than touching the ' +
    'filesystem; existing happy paths are unaffected', async () => {
    const { app } = harness;
    const createRes = await request(app)
      .post('/api/runs')
      .send({ scenario: 'triad', provider: 'stub' })
      .expect(201);
    const { runId, branch } = createRes.body as { runId: string; branch: string };
    await request(app).post(`/api/runs/${runId}/step`).expect(200);

    // `..` alone is normalized away by Express's own router before any handler runs (it
    // collapses `/api/runs/../status` to `/api/status`, which 404s — a different, pre-existing
    // layer of protection) — the id values below are the ones that DO reach `requireRun`, where
    // `assertSafeId` is the only thing standing between them and a path join.
    const traversalIds = ['..%2F..%2Fetc%2Fpasswd', '%2e%2e%2f', 'a%2Fb', 'a%5Cb'];
    for (const id of traversalIds) {
      await request(app).get(`/api/runs/${id}/status`).expect(400);
    }
    await request(app).get('/api/runs/../status').expect(404);

    await request(app)
      .get(`/api/runs/${runId}/agents/${encodeURIComponent('../../etc/passwd')}/context`)
      .query({ tick: 0 })
      .expect(400);

    await request(app)
      .get(`/api/runs/${runId}/events`)
      .query({ branch: '../../etc/passwd' })
      .expect(400);

    await request(app)
      .post('/api/runs')
      .send({ scenario: '../../etc/passwd', provider: 'stub' })
      .expect(400);

    // Happy paths: real ids with dots/hyphens (matching e.g. `triad-root`, `forged.3.slug`)
    // still work fine.
    await request(app).get(`/api/runs/${runId}/status`).expect(200);
    await request(app)
      .get(`/api/runs/${runId}/agents/zeus/context`)
      .query({ branch, tick: 0 })
      .expect(200);
  });
});

describe('DELETE /api/runs/:id', () => {
  let harness: TestHarness;

  beforeEach(() => {
    harness = makeHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  it('removes the run so the console can start over from setup', async () => {
    const { app, runsDir } = harness;
    await request(app).post('/api/runs').send({ scenario: 'triad', provider: 'stub' }).expect(201);
    await request(app).post('/api/runs/triad/step').expect(200);

    await request(app).delete('/api/runs/triad').expect(204);

    expect(readdirSync(runsDir).filter((f) => f.startsWith('triad'))).toEqual([]);
    const runsRes = await request(app).get('/api/runs').expect(200);
    expect(runsRes.body).toEqual([]);
    await request(app).get('/api/runs/triad/status').expect(404);
    await request(app).delete('/api/runs/triad').expect(404);

    await request(app).post('/api/runs').send({ scenario: 'triad', provider: 'stub' }).expect(201);
    const statusRes = await request(app).get('/api/runs/triad/status').expect(200);
    expect(statusRes.body.tick).toBe(0);
    expect(statusRes.body.phase).toBe('assembling');
  });

  it('stub runs act: a stepped tick carries declarations', async () => {
    const { app } = harness;
    await request(app).post('/api/runs').send({ scenario: 'triad', provider: 'stub' }).expect(201);
    await request(app).post('/api/runs/triad/step').expect(200);
    const eventsRes = await request(app)
      .get('/api/runs/triad/events')
      .query({ tick: 0 })
      .expect(200);
    const declared = (eventsRes.body as { type: string }[]).filter(
      (e) => e.type === 'action.declared',
    );
    expect(declared.length).toBeGreaterThan(0);
  });
});
