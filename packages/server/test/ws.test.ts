import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { attachWs } from '../src/ws.js';
import type { TestHarness } from './support.js';
import { makeHarness } from './support.js';

describe('WebSocket feed', () => {
  let harness: TestHarness;

  beforeEach(() => {
    harness = makeHarness();
  });

  afterEach(() => {
    harness.cleanup();
  });

  it('initial status carries the same token cluster the HTTP status does', async () => {
    const { app, runManager } = harness;
    const createRes = await request(app)
      .post('/api/runs')
      .send({ scenario: 'triad', provider: 'stub' })
      .expect(201);
    const { runId, branch } = createRes.body as { runId: string; branch: string };
    await request(app).post(`/api/runs/${runId}/step`).expect(200);

    const server = createServer(app);
    attachWs(server, runManager);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;

    const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?run=${runId}&branch=${branch}`);
    const first = await new Promise<{ kind: string; status: { tokens: unknown } }>(
      (resolve, reject) => {
        socket.once('message', (data) => resolve(JSON.parse(String(data))));
        socket.once('error', reject);
      },
    );

    socket.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));

    expect(first.kind).toBe('status');
    expect(first.status.tokens).toMatchObject({
      perTick: expect.any(Number),
      total: expect.any(Number),
    });
  });
});
