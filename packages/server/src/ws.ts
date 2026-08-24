import type { IncomingMessage, Server } from 'node:http';
import { WebSocketServer } from 'ws';
import type { RunManager } from './runs.js';
import { statusPayload } from './status.js';

/**
 * `/ws?run=&branch=` (Task 12): server pushes `{ kind: 'events', events }` batches on every
 * `Engine.onEvents` notification for the requested run/branch, and `{ kind: 'status', status }`
 * whenever the tick phase changes as a result. No client->server commands — HTTP does that; any
 * inbound message is ignored.
 */
export function attachWs(server: Server, runManager: RunManager): WebSocketServer {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (socket, req: IncomingMessage) => {
    const url = new URL(req.url ?? '/ws', 'http://localhost');
    const runId = url.searchParams.get('run');
    const branch = url.searchParams.get('branch');

    if (!runId) {
      socket.close(1008, 'missing ?run=');
      return;
    }
    const entry = runManager.get(runId);
    if (!entry) {
      socket.close(1008, `no run '${runId}'`);
      return;
    }

    const targetBranch = branch ?? entry.engine.currentBranch();
    let lastPhase: string | null = null;

    const send = (payload: unknown): void => {
      if (socket.readyState === socket.OPEN) {
        socket.send(JSON.stringify(payload));
      }
    };

    // Initial status so a client doesn't have to wait for the next event batch to know where
    // the run stands.
    lastPhase = entry.engine.status().phase;
    send({ kind: 'status', status: statusPayload(entry) });

    const unsubscribe = entry.engine.onEvents((events) => {
      const relevant = events.filter((e) => e.branchId === targetBranch);
      if (relevant.length === 0) {
        return;
      }
      send({ kind: 'events', events: relevant });

      const phase = entry.engine.status().phase;
      if (phase !== lastPhase) {
        lastPhase = phase;
        send({ kind: 'status', status: statusPayload(entry) });
      }
    });

    const unsubscribeStatus = entry.engine.onStatusChange(() => {
      lastPhase = entry.engine.status().phase;
      send({ kind: 'status', status: statusPayload(entry) });
    });

    socket.on('close', () => {
      unsubscribe();
      unsubscribeStatus();
    });
    // Minor 9: an unhandled 'error' on a ws socket (e.g. a mid-write ECONNRESET) would otherwise
    // surface as an uncaught exception at the process level — 'close' still fires afterward and
    // does the real cleanup (unsubscribe), so this listener only needs to exist, not do anything.
    socket.on('error', () => undefined);
  });

  return wss;
}
