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
});
