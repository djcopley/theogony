import { randomUUID } from 'node:crypto';
import type { AgentId, BranchId, RunId, SimEvent, TickPhase } from '@theogony/core';
import type { Database, Statement } from 'better-sqlite3';
import { openDb } from './db.js';

/** Persisted cause of a non-'active' run status (Task 9, Spec §A2.3/§A2.4). Additive
 * `stalled_cause` column: NULL whenever `status` is 'active' or 'complete'. */
export type StalledCause = 'auth' | 'quota' | 'model-error' | 'cost-ceiling';

export interface RunRow {
  id: RunId;
  createdAtTick: 0;
  scenarioId: string;
  seed: string;
  /** fully resolved scenario snapshot (Spec §A6.3) */
  configJson: string;
  status: 'active' | 'paused' | 'stalled' | 'complete';
  tokenCeiling: number | null;
  stalledCause: StalledCause | null;
}

export interface BranchRow {
  id: BranchId;
  runId: RunId;
  parentBranchId: BranchId | null;
  forkTick: number;
  name: string;
}

export interface ModelCallRow {
  id: number;
  runId: RunId;
  branchId: BranchId;
  tick: number;
  agent: AgentId;
  model: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  promptPath: string;
  responsePath: string;
  status: 'ok' | 'error';
  error: string | null;
}

export interface Repository {
  createRun(row: Omit<RunRow, 'status' | 'stalledCause'>): void;
  getRun(id: RunId): RunRow | null;
  /** `cause` defaults to `null` (i.e. `setRunStatus(id, 'active')` clears any prior cause). */
  setRunStatus(id: RunId, status: RunRow['status'], cause?: StalledCause | null): void;
  /** Task 9: additive setter so a later API (Task 21) can PATCH the ceiling the engine reads
   * from the run row. `null` disables the ceiling. */
  setTokenCeiling(id: RunId, tokenCeiling: number | null): void;
  /** root branch: parentBranchId null, forkTick 0 */
  createBranch(row: BranchRow): void;
  listBranches(runId: RunId): BranchRow[];
  /** one row, no copying */
  createFork(runId: RunId, parent: BranchId, forkTick: number, name: string): BranchRow;
  /** single transaction; enforces (branch, tick, seq) uniqueness */
  appendEvents(events: SimEvent[]): void;
  /** parent chain up to forkTick (exclusive), then own events (Spec §A4.1) */
  readBranch(runId: RunId, branch: BranchId, uptoTick: number): SimEvent[];
  readTick(runId: RunId, branch: BranchId, tick: number): SimEvent[];
  /** -1 when empty */
  maxTick(runId: RunId, branch: BranchId): number;
  getPhase(runId: RunId, branch: BranchId): { tick: number; phase: TickPhase } | null;
  /** persisted state machine (Spec §A3.1) */
  setPhase(runId: RunId, branch: BranchId, tick: number, phase: TickPhase): void;
  saveSnapshot(runId: RunId, branch: BranchId, tick: number, name: string, data: unknown): void;
  /** latest snapshot at or before uptoTick */
  getSnapshot(
    runId: RunId,
    branch: BranchId,
    name: string,
    uptoTick: number,
  ): { tick: number; data: unknown } | null;
  recordModelCall(row: Omit<ModelCallRow, 'id'>): void;
  listModelCalls(runId: RunId, branch: BranchId, tick?: number): ModelCallRow[];
  totalTokens(runId: RunId): number;
  /** Task 12: idempotent (INSERT OR REPLACE) upsert of one tick's narration, keyed
   * (runId, branchId, tick). */
  saveNarration(row: NarrationRow): void;
  /** Narrations for `branch` with `tick` in `[fromTick, toTick]`, ordered by tick ascending. */
  listNarration(runId: RunId, branch: BranchId, fromTick: number, toTick: number): NarrationRow[];
  close(): void;
}

/** One tick's narration (Task 12): stored in the `narrations` TABLE only, never as an event. */
export interface NarrationRow {
  runId: RunId;
  branchId: BranchId;
  tick: number;
  title: string;
  prose: string;
  eventSeqs: number[];
}

// --- Raw row shapes, one per SQL column, as better-sqlite3 hands them back. ---

interface RunRowRaw {
  id: string;
  created_at_tick: number;
  scenario_id: string;
  seed: string;
  config_json: string;
  status: string;
  token_ceiling: number | null;
  stalled_cause: string | null;
}

interface BranchRowRaw {
  id: string;
  run_id: string;
  parent_branch_id: string | null;
  fork_tick: number;
  name: string;
}

interface EventRowRaw {
  run_id: string;
  branch_id: string;
  tick: number;
  seq: number;
  type: string;
  actor: string | null;
  target: string | null;
  location: string | null;
  visibility: string;
  payload: string;
  intervention: number;
}

interface ModelCallRowRaw {
  id: number;
  run_id: string;
  branch_id: string;
  tick: number;
  agent: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  latency_ms: number;
  prompt_path: string;
  response_path: string;
  status: string;
  error: string | null;
}

function toRunRow(r: RunRowRaw): RunRow {
  return {
    id: r.id,
    createdAtTick: 0,
    scenarioId: r.scenario_id,
    seed: r.seed,
    configJson: r.config_json,
    status: r.status as RunRow['status'],
    tokenCeiling: r.token_ceiling,
    stalledCause: r.stalled_cause as RunRow['stalledCause'],
  };
}

function toBranchRow(r: BranchRowRaw): BranchRow {
  return {
    id: r.id,
    runId: r.run_id,
    parentBranchId: r.parent_branch_id,
    forkTick: r.fork_tick,
    name: r.name,
  };
}

function toSimEvent(r: EventRowRaw): SimEvent {
  return {
    runId: r.run_id,
    branchId: r.branch_id,
    tick: r.tick,
    seq: r.seq,
    type: r.type,
    actor: r.actor,
    target: r.target,
    location: r.location,
    visibility: JSON.parse(r.visibility) as SimEvent['visibility'],
    payload: JSON.parse(r.payload) as SimEvent['payload'],
    intervention: r.intervention === 1,
  };
}

function toModelCallRow(r: ModelCallRowRaw): ModelCallRow {
  return {
    id: r.id,
    runId: r.run_id,
    branchId: r.branch_id,
    tick: r.tick,
    agent: r.agent,
    model: r.model,
    inputTokens: r.input_tokens,
    outputTokens: r.output_tokens,
    latencyMs: r.latency_ms,
    promptPath: r.prompt_path,
    responsePath: r.response_path,
    status: r.status as ModelCallRow['status'],
    error: r.error,
  };
}

/** One segment of a branch's ancestry: its own rows, tick-bounded to [lower, upper). */
interface Segment {
  branchId: BranchId;
  lowerInclusive: number;
  upperExclusive: number;
}

class SqliteRepository implements Repository {
  private readonly db: Database;
  private readonly stmts: {
    insertRun: Statement;
    getRun: Statement;
    setRunStatus: Statement;
    setTokenCeiling: Statement;
    insertBranch: Statement;
    listBranches: Statement;
    getBranch: Statement;
    insertEvent: Statement;
    eventsInRange: Statement;
    eventAtTick: Statement;
    maxTickInRange: Statement;
    getPhase: Statement;
    upsertPhase: Statement;
    insertSnapshot: Statement;
    getSnapshot: Statement;
    insertModelCall: Statement;
    listModelCalls: Statement;
    listModelCallsAtTick: Statement;
    totalTokens: Statement;
    upsertNarration: Statement;
    listNarration: Statement;
  };

  constructor(dbPath: string | ':memory:') {
    this.db = openDb(dbPath);
    this.stmts = {
      insertRun: this.db.prepare(
        `INSERT INTO runs (id, created_at_tick, scenario_id, seed, config_json, status, token_ceiling, stalled_cause)
         VALUES (@id, @createdAtTick, @scenarioId, @seed, @configJson, @status, @tokenCeiling, NULL)`,
      ),
      getRun: this.db.prepare('SELECT * FROM runs WHERE id = ?'),
      setRunStatus: this.db.prepare('UPDATE runs SET status = ?, stalled_cause = ? WHERE id = ?'),
      setTokenCeiling: this.db.prepare('UPDATE runs SET token_ceiling = ? WHERE id = ?'),
      insertBranch: this.db.prepare(
        `INSERT INTO branches (id, run_id, parent_branch_id, fork_tick, name)
         VALUES (@id, @runId, @parentBranchId, @forkTick, @name)`,
      ),
      listBranches: this.db.prepare('SELECT * FROM branches WHERE run_id = ?'),
      getBranch: this.db.prepare('SELECT * FROM branches WHERE id = ? AND run_id = ?'),
      insertEvent: this.db.prepare(
        `INSERT INTO events (run_id, branch_id, tick, seq, type, actor, target, location, visibility, payload, intervention)
         VALUES (@runId, @branchId, @tick, @seq, @type, @actor, @target, @location, @visibility, @payload, @intervention)`,
      ),
      eventsInRange: this.db.prepare(
        `SELECT * FROM events WHERE run_id = ? AND branch_id = ? AND tick >= ? AND tick < ?
         ORDER BY tick ASC, seq ASC`,
      ),
      eventAtTick: this.db.prepare(
        'SELECT * FROM events WHERE run_id = ? AND branch_id = ? AND tick = ? ORDER BY seq ASC',
      ),
      maxTickInRange: this.db.prepare(
        'SELECT MAX(tick) as maxTick FROM events WHERE run_id = ? AND branch_id = ? AND tick >= ? AND tick < ?',
      ),
      getPhase: this.db.prepare(
        'SELECT tick, phase FROM tick_state WHERE run_id = ? AND branch_id = ?',
      ),
      upsertPhase: this.db.prepare(
        `INSERT INTO tick_state (run_id, branch_id, tick, phase) VALUES (?, ?, ?, ?)
         ON CONFLICT (run_id, branch_id) DO UPDATE SET tick = excluded.tick, phase = excluded.phase`,
      ),
      insertSnapshot: this.db.prepare(
        'INSERT INTO snapshots (run_id, branch_id, name, tick, data) VALUES (?, ?, ?, ?, ?)',
      ),
      getSnapshot: this.db.prepare(
        `SELECT tick, data FROM snapshots WHERE run_id = ? AND branch_id = ? AND name = ? AND tick <= ?
         ORDER BY tick DESC LIMIT 1`,
      ),
      insertModelCall: this.db.prepare(
        `INSERT INTO model_calls (run_id, branch_id, tick, agent, model, input_tokens, output_tokens, latency_ms, prompt_path, response_path, status, error)
         VALUES (@runId, @branchId, @tick, @agent, @model, @inputTokens, @outputTokens, @latencyMs, @promptPath, @responsePath, @status, @error)`,
      ),
      listModelCalls: this.db.prepare(
        'SELECT * FROM model_calls WHERE run_id = ? AND branch_id = ? ORDER BY tick ASC, id ASC',
      ),
      listModelCallsAtTick: this.db.prepare(
        'SELECT * FROM model_calls WHERE run_id = ? AND branch_id = ? AND tick = ? ORDER BY id ASC',
      ),
      totalTokens: this.db.prepare(
        'SELECT COALESCE(SUM(input_tokens + output_tokens), 0) as total FROM model_calls WHERE run_id = ?',
      ),
      upsertNarration: this.db.prepare(
        `INSERT INTO narrations (run_id, branch_id, tick, title, prose, event_seqs)
         VALUES (@runId, @branchId, @tick, @title, @prose, @eventSeqs)
         ON CONFLICT (run_id, branch_id, tick) DO UPDATE SET
           title = excluded.title, prose = excluded.prose, event_seqs = excluded.event_seqs`,
      ),
      listNarration: this.db.prepare(
        `SELECT * FROM narrations WHERE run_id = ? AND branch_id = ? AND tick >= ? AND tick <= ?
         ORDER BY tick ASC`,
      ),
    };
  }

  createRun(row: Omit<RunRow, 'status' | 'stalledCause'>): void {
    this.stmts.insertRun.run({
      id: row.id,
      createdAtTick: row.createdAtTick,
      scenarioId: row.scenarioId,
      seed: row.seed,
      configJson: row.configJson,
      status: 'active',
      tokenCeiling: row.tokenCeiling,
    });
  }

  getRun(id: RunId): RunRow | null {
    const row = this.stmts.getRun.get(id) as RunRowRaw | undefined;
    return row ? toRunRow(row) : null;
  }

  setRunStatus(id: RunId, status: RunRow['status'], cause: StalledCause | null = null): void {
    this.stmts.setRunStatus.run(status, cause, id);
  }

  setTokenCeiling(id: RunId, tokenCeiling: number | null): void {
    this.stmts.setTokenCeiling.run(tokenCeiling, id);
  }

  createBranch(row: BranchRow): void {
    this.stmts.insertBranch.run({
      id: row.id,
      runId: row.runId,
      parentBranchId: row.parentBranchId,
      forkTick: row.forkTick,
      name: row.name,
    });
  }

  listBranches(runId: RunId): BranchRow[] {
    const rows = this.stmts.listBranches.all(runId) as BranchRowRaw[];
    return rows.map(toBranchRow);
  }

  createFork(runId: RunId, parent: BranchId, forkTick: number, name: string): BranchRow {
    const id = randomUUID();
    const row: BranchRow = { id, runId, parentBranchId: parent, forkTick, name };
    this.createBranch(row);
    return row;
  }

  appendEvents(events: SimEvent[]): void {
    const insertMany = this.db.transaction((evs: SimEvent[]) => {
      for (const e of evs) {
        this.stmts.insertEvent.run({
          runId: e.runId,
          branchId: e.branchId,
          tick: e.tick,
          seq: e.seq,
          type: e.type,
          actor: e.actor,
          target: e.target,
          location: e.location,
          visibility: JSON.stringify(e.visibility),
          payload: JSON.stringify(e.payload),
          intervention: e.intervention ? 1 : 0,
        });
      }
    });
    insertMany(events);
  }

  /**
   * Walks the branch's ancestry from the leaf up to the root, returning one Segment per
   * branch in the chain (leaf first). Each ancestor's segment is bounded above (exclusive)
   * by the fork tick of the branch immediately below it in the chain, and below (inclusive)
   * by its own fork tick (0 for the root). The leaf segment's upper bound is left
   * unbounded (Number.POSITIVE_INFINITY); callers cap it as needed.
   */
  private resolveChain(runId: RunId, branch: BranchId): Segment[] {
    const segments: Segment[] = [];
    let upperExclusive = Number.POSITIVE_INFINITY;
    let current = this.getBranchRowOrThrow(runId, branch);
    for (;;) {
      segments.push({
        branchId: current.id,
        lowerInclusive: current.forkTick,
        upperExclusive,
      });
      if (current.parentBranchId === null) {
        break;
      }
      upperExclusive = current.forkTick;
      current = this.getBranchRowOrThrow(runId, current.parentBranchId);
    }
    return segments;
  }

  private getBranchRowOrThrow(runId: RunId, branchId: BranchId): BranchRow {
    const row = this.stmts.getBranch.get(branchId, runId) as BranchRowRaw | undefined;
    if (!row) {
      throw new Error(`branch not found: run=${runId} branch=${branchId}`);
    }
    return toBranchRow(row);
  }

  readBranch(runId: RunId, branch: BranchId, uptoTick: number): SimEvent[] {
    const segments = this.resolveChain(runId, branch);
    const events: SimEvent[] = [];
    for (const seg of segments) {
      const upper = Math.min(seg.upperExclusive, uptoTick + 1);
      if (upper <= seg.lowerInclusive) {
        continue;
      }
      const rows = this.stmts.eventsInRange.all(
        runId,
        seg.branchId,
        seg.lowerInclusive,
        upper,
      ) as EventRowRaw[];
      for (const row of rows) {
        events.push(toSimEvent(row));
      }
    }
    events.sort((a, b) => a.tick - b.tick || a.seq - b.seq);
    return events;
  }

  readTick(runId: RunId, branch: BranchId, tick: number): SimEvent[] {
    const segments = this.resolveChain(runId, branch);
    const seg = segments.find((s) => tick >= s.lowerInclusive && tick < s.upperExclusive);
    if (!seg) {
      return [];
    }
    const rows = this.stmts.eventAtTick.all(runId, seg.branchId, tick) as EventRowRaw[];
    return rows.map(toSimEvent);
  }

  maxTick(runId: RunId, branch: BranchId): number {
    const segments = this.resolveChain(runId, branch);
    for (const seg of segments) {
      const upper = seg.upperExclusive === Number.POSITIVE_INFINITY ? 1e15 : seg.upperExclusive;
      const row = this.stmts.maxTickInRange.get(runId, seg.branchId, seg.lowerInclusive, upper) as
        | { maxTick: number | null }
        | undefined;
      if (row?.maxTick !== null && row?.maxTick !== undefined) {
        return row.maxTick;
      }
    }
    return -1;
  }

  getPhase(runId: RunId, branch: BranchId): { tick: number; phase: TickPhase } | null {
    const row = this.stmts.getPhase.get(runId, branch) as
      | { tick: number; phase: string }
      | undefined;
    return row ? { tick: row.tick, phase: row.phase as TickPhase } : null;
  }

  setPhase(runId: RunId, branch: BranchId, tick: number, phase: TickPhase): void {
    this.stmts.upsertPhase.run(runId, branch, tick, phase);
  }

  saveSnapshot(runId: RunId, branch: BranchId, tick: number, name: string, data: unknown): void {
    this.stmts.insertSnapshot.run(runId, branch, name, tick, JSON.stringify(data));
  }

  getSnapshot(
    runId: RunId,
    branch: BranchId,
    name: string,
    uptoTick: number,
  ): { tick: number; data: unknown } | null {
    const row = this.stmts.getSnapshot.get(runId, branch, name, uptoTick) as
      | { tick: number; data: string }
      | undefined;
    return row ? { tick: row.tick, data: JSON.parse(row.data) as unknown } : null;
  }

  recordModelCall(row: Omit<ModelCallRow, 'id'>): void {
    this.stmts.insertModelCall.run({
      runId: row.runId,
      branchId: row.branchId,
      tick: row.tick,
      agent: row.agent,
      model: row.model,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
      latencyMs: row.latencyMs,
      promptPath: row.promptPath,
      responsePath: row.responsePath,
      status: row.status,
      error: row.error,
    });
  }

  listModelCalls(runId: RunId, branch: BranchId, tick?: number): ModelCallRow[] {
    const rows = (
      tick === undefined
        ? this.stmts.listModelCalls.all(runId, branch)
        : this.stmts.listModelCallsAtTick.all(runId, branch, tick)
    ) as ModelCallRowRaw[];
    return rows.map(toModelCallRow);
  }

  totalTokens(runId: RunId): number {
    const row = this.stmts.totalTokens.get(runId) as { total: number };
    return row.total;
  }

  saveNarration(row: NarrationRow): void {
    this.stmts.upsertNarration.run({
      runId: row.runId,
      branchId: row.branchId,
      tick: row.tick,
      title: row.title,
      prose: row.prose,
      eventSeqs: JSON.stringify(row.eventSeqs),
    });
  }

  listNarration(runId: RunId, branch: BranchId, fromTick: number, toTick: number): NarrationRow[] {
    const rows = this.stmts.listNarration.all(runId, branch, fromTick, toTick) as {
      run_id: string;
      branch_id: string;
      tick: number;
      title: string;
      prose: string;
      event_seqs: string;
    }[];
    return rows.map((r) => ({
      runId: r.run_id,
      branchId: r.branch_id,
      tick: r.tick,
      title: r.title,
      prose: r.prose,
      eventSeqs: JSON.parse(r.event_seqs) as number[],
    }));
  }

  close(): void {
    this.db.close();
  }
}

export function openRepository(dbPath: string | ':memory:'): Repository {
  return new SqliteRepository(dbPath);
}
