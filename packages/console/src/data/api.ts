import type { AgentId, BranchId, RunId, Scenario, SimEvent, TickPhase } from '@theogony/core';

/* Typed fetch client for every Task 12 HTTP endpoint. Server-shaped responses that don't have
   a matching `@theogony/core` type get a local interface here, mirroring the JSON `http.ts`
   actually sends (see packages/server/src/http.ts) rather than re-deriving it from scratch. */

/** Mirrors `Engine.status()` (`packages/engine/src/engine.ts`) plus the `tokens` the server's
 * `statusPayload()` merges in. `agents` is per-agent think state for the current tick. */
export interface RunStatus {
  tick: number;
  phase: TickPhase;
  runStatus: 'active' | 'paused' | 'stalled' | 'complete';
  stalledCause?: 'auth' | 'quota' | 'model-error' | 'cost-ceiling' | undefined;
  agents: {
    agent: AgentId;
    state: 'idle' | 'thinking' | 'declared' | 'error';
    error?: string | undefined;
  }[];
  tokens: { perTick: number; total: number };
  stepping: boolean;
  playing: boolean;
}

export interface RunListEntry {
  runId: RunId;
  scenarioId: string;
  status: string;
}

export interface BranchInfo {
  id: BranchId;
  runId: RunId;
  parentBranchId: BranchId | null;
  forkTick: number;
  name: string;
}

export interface ScenarioSummary {
  id: string;
  name: string;
  agentCount: number;
  factionCount: number;
  tiers: string[];
  divergenceThreshold: number;
}

export interface FateCard {
  id: string;
  name: string;
  description: string;
  affectedLocations: string[];
  deltas: {
    populationPct?: number;
    worshipPct?: number;
    powerDelta?: Record<string, number>;
  };
}

export interface ModelCallInfo {
  agent: AgentId;
  inputTokens: number;
  outputTokens: number;
  [key: string]: unknown;
}

export interface AgentContext {
  prompt: string;
  response: unknown;
  modelCall: ModelCallInfo | null;
}

export interface NarrationRow {
  tick: number;
  title: string;
  prose: string;
  eventSeqs: number[];
}

export interface InterveneResult {
  preview: boolean;
  events: SimEvent[] | unknown[];
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`${init?.method ?? 'GET'} ${path} -> ${res.status}: ${body}`);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

function qs(params: Record<string, string | number | undefined>): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined) as [
    string,
    string | number,
  ][];
  if (entries.length === 0) {
    return '';
  }
  const search = new URLSearchParams(entries.map(([k, v]) => [k, String(v)]));
  return `?${search.toString()}`;
}

export const api = {
  listRuns(): Promise<RunListEntry[]> {
    return req('/api/runs');
  },

  createRun(
    scenario: string,
    provider: 'stub' | 'subscription',
    tokenCeiling?: number,
  ): Promise<{ runId: RunId; branch: BranchId }> {
    return req('/api/runs', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ scenario, provider, tokenCeiling }),
    });
  },

  deleteRun(runId: RunId): Promise<void> {
    return req(`/api/runs/${runId}`, { method: 'DELETE' });
  },

  status(runId: RunId): Promise<RunStatus> {
    return req(`/api/runs/${runId}/status`);
  },

  /** The exact `Scenario` config the run was booted with (a Task 15 addition to `http.ts`,
   * `GET /api/runs/:id/scenario`) — the console needs the full agent/location config to fold
   * `@theogony/core` projections client-side; `GET /api/scenarios` only lists id/name/summary. */
  scenario(runId: RunId): Promise<Scenario> {
    return req(`/api/runs/${runId}/scenario`);
  },

  step(runId: RunId): Promise<RunStatus> {
    return req(`/api/runs/${runId}/step`, { method: 'POST' });
  },

  play(runId: RunId, delayMs: number): Promise<RunStatus> {
    return req(`/api/runs/${runId}/play`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ delayMs }),
    });
  },

  pause(runId: RunId): Promise<RunStatus> {
    return req(`/api/runs/${runId}/pause`, { method: 'POST' });
  },

  /** `PATCH /api/runs/:id` — raises (or clears, `null`) a run's token ceiling. The cost-ceiling
   * banner's "raise ceiling and resume" affordance calls this, then `play`, to unpause a run
   * that hit its budget (Task 21). */
  patchRun(runId: RunId, tokenCeiling: number | null): Promise<RunStatus> {
    return req(`/api/runs/${runId}`, {
      method: 'PATCH',
      headers: JSON_HEADERS,
      body: JSON.stringify({ tokenCeiling }),
    });
  },

  events(
    runId: RunId,
    opts: { branch?: string; fromTick?: number; toTick?: number } = {},
  ): Promise<SimEvent[]> {
    return req(`/api/runs/${runId}/events${qs(opts)}`);
  },

  projection<T = unknown>(
    runId: RunId,
    name: string,
    opts: { branch?: string; tick?: number } = {},
  ): Promise<T> {
    return req(`/api/runs/${runId}/projection/${name}${qs(opts)}`);
  },

  agentContext(
    runId: RunId,
    agent: AgentId,
    opts: { branch?: string; tick?: number } = {},
  ): Promise<AgentContext> {
    return req(`/api/runs/${runId}/agents/${agent}/context${qs(opts)}`);
  },

  branches(runId: RunId): Promise<BranchInfo[]> {
    return req(`/api/runs/${runId}/branches`);
  },

  fork(runId: RunId, atTick: number, name: string): Promise<{ branchId: BranchId }> {
    return req(`/api/runs/${runId}/fork`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ atTick, name }),
    });
  },

  useBranch(runId: RunId, branch: string): Promise<RunStatus> {
    return req(`/api/runs/${runId}/branch`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ branch }),
    });
  },

  narration(
    runId: RunId,
    opts: { branch?: string; fromTick?: number; toTick?: number } = {},
  ): Promise<NarrationRow[]> {
    return req(`/api/runs/${runId}/narration${qs(opts)}`);
  },

  scenarios(): Promise<ScenarioSummary[]> {
    return req('/api/scenarios');
  },

  fateCards(): Promise<FateCard[]> {
    return req('/api/fate-cards');
  },

  intervene(runId: RunId, lever: string, body: Record<string, unknown>): Promise<InterveneResult> {
    return req(`/api/runs/${runId}/intervene/${lever}`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify(body),
    });
  },
};

export type Api = typeof api;
