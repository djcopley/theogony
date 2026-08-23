import type { SimEvent } from '@theogony/core';
import type { RunStatus } from './api';

/* WS client for `/ws?run=&branch=` (Task 12, packages/server/src/ws.ts). The server pushes
   `{kind:'events', events}` batches and `{kind:'status', status}` on phase change — no
   client->server commands. Reconnects with exponential backoff (capped ~5s) on any close/error
   so a dropped connection during a long run doesn't leave the console silently stale. */

export type SocketMessage =
  | { kind: 'events'; events: SimEvent[] }
  | { kind: 'status'; status: RunStatus };

export interface RunSocket {
  onMessage(cb: (msg: SocketMessage) => void): () => void;
  close(): void;
}

const INITIAL_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 5000;

/** Injectable so tests can supply a fake WebSocket constructor. */
export type WebSocketFactory = (url: string) => WebSocket;

const defaultFactory: WebSocketFactory = (url) => new WebSocket(url);

export function connectRunSocket(
  runId: string,
  branch?: string,
  createSocket: WebSocketFactory = defaultFactory,
): RunSocket {
  const listeners = new Set<(msg: SocketMessage) => void>();
  let socket: WebSocket | null = null;
  let closedByUser = false;
  let backoff = INITIAL_BACKOFF_MS;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const url = (): string => {
    const proto = typeof location !== 'undefined' && location.protocol === 'https:' ? 'wss' : 'ws';
    const host = typeof location !== 'undefined' ? location.host : 'localhost';
    const params = new URLSearchParams({ run: runId });
    if (branch) {
      params.set('branch', branch);
    }
    return `${proto}://${host}/ws?${params.toString()}`;
  };

  const scheduleReconnect = (): void => {
    if (closedByUser) {
      return;
    }
    if (reconnectTimer) {
      return;
    }
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
      connect();
    }, backoff);
  };

  function connect(): void {
    if (closedByUser) {
      return;
    }
    const ws = createSocket(url());
    socket = ws;
    ws.onopen = () => {
      backoff = INITIAL_BACKOFF_MS;
    };
    ws.onmessage = (ev: MessageEvent) => {
      try {
        const msg = JSON.parse(String(ev.data)) as SocketMessage;
        for (const cb of listeners) {
          cb(msg);
        }
      } catch {
        // ignore malformed frames
      }
    };
    ws.onclose = () => {
      scheduleReconnect();
    };
    ws.onerror = () => {
      ws.close();
    };
  }

  connect();

  return {
    onMessage(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    close() {
      closedByUser = true;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      socket?.close();
    },
  };
}
