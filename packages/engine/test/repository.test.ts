import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SimEvent } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDb } from '../src/persistence/db.js';
import { openRepository } from '../src/persistence/index.js';
import type { Repository } from '../src/persistence/index.js';

const RUN_ID = 'run-1';
const ROOT_BRANCH = 'branch-root';

function makeEvent(overrides: Partial<SimEvent> & { tick: number; seq: number }): SimEvent {
  return {
    runId: RUN_ID,
    branchId: ROOT_BRANCH,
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

describe('openRepository(:memory:)', () => {
  let repo: Repository;

  beforeEach(() => {
    repo = openRepository(':memory:');
    repo.createRun({
      id: RUN_ID,
      createdAtTick: 0,
      scenarioId: 'triad',
      seed: 'seed-1',
      configJson: '{}',
      tokenCeiling: null,
    });
    repo.createBranch({
      id: ROOT_BRANCH,
      runId: RUN_ID,
      parentBranchId: null,
      forkTick: 0,
      name: 'root',
    });
  });

  afterEach(() => {
    repo.close();
  });

  it('createRun defaults status to active; setRunStatus updates it', () => {
    expect(repo.getRun(RUN_ID)?.status).toBe('active');
    repo.setRunStatus(RUN_ID, 'paused');
    expect(repo.getRun(RUN_ID)?.status).toBe('paused');
    expect(repo.getRun('missing')).toBeNull();
  });

  it('listBranches returns all branches for a run', () => {
    const child = repo.createFork(RUN_ID, ROOT_BRANCH, 2, 'child');
    const branches = repo.listBranches(RUN_ID);
    expect(branches.map((b) => b.id).sort()).toEqual([ROOT_BRANCH, child.id].sort());
  });

  it('reports journal_mode=memory for an in-memory db', () => {
    // :memory: databases cannot use WAL; better-sqlite3/SQLite reports 'memory' here.
    const db = openDb(':memory:');
    try {
      const rows = db.pragma('journal_mode') as { journal_mode: string }[];
      expect(rows[0]?.journal_mode).toBe('memory');
    } finally {
      db.close();
    }
  });

  it('appends events and reads them back in (tick, seq) order', () => {
    const events: SimEvent[] = [
      makeEvent({ tick: 1, seq: 1, type: 'b' }),
      makeEvent({ tick: 0, seq: 0, type: 'a' }),
      makeEvent({ tick: 1, seq: 0, type: 'c' }),
    ];
    repo.appendEvents(events);
    const read = repo.readBranch(RUN_ID, ROOT_BRANCH, 10);
    expect(read.map((e) => [e.tick, e.seq])).toEqual([
      [0, 0],
      [1, 0],
      [1, 1],
    ]);
    expect(read.map((e) => e.type)).toEqual(['a', 'c', 'b']);
  });

  it('rejects duplicate (branch, tick, seq)', () => {
    repo.appendEvents([makeEvent({ tick: 0, seq: 0, type: 'a' })]);
    expect(() => repo.appendEvents([makeEvent({ tick: 0, seq: 0, type: 'dup' })])).toThrow();
  });

  it('appendEvents is a single transaction: a duplicate in a batch rolls back the whole batch', () => {
    repo.appendEvents([makeEvent({ tick: 0, seq: 0, type: 'a' })]);
    expect(() =>
      repo.appendEvents([
        makeEvent({ tick: 1, seq: 0, type: 'b' }),
        makeEvent({ tick: 0, seq: 0, type: 'dup' }),
      ]),
    ).toThrow();
    // The non-duplicate event from the failed batch must not have been persisted.
    const read = repo.readBranch(RUN_ID, ROOT_BRANCH, 10);
    expect(read).toHaveLength(1);
  });

  it('fork read semantics: parent chain up to forkTick (exclusive), then own events', () => {
    for (let tick = 0; tick <= 5; tick++) {
      repo.appendEvents([makeEvent({ tick, seq: 0, type: `parent-${tick}` })]);
    }
    const child = repo.createFork(RUN_ID, ROOT_BRANCH, 3, 'child');
    expect(child.parentBranchId).toBe(ROOT_BRANCH);
    expect(child.forkTick).toBe(3);

    repo.appendEvents([
      makeEvent({ runId: RUN_ID, branchId: child.id, tick: 4, seq: 0, type: 'child-4' }),
      makeEvent({ runId: RUN_ID, branchId: child.id, tick: 5, seq: 0, type: 'child-5' }),
    ]);

    const read = repo.readBranch(RUN_ID, child.id, 10);
    expect(read.map((e) => e.type)).toEqual([
      'parent-0',
      'parent-1',
      'parent-2',
      'child-4',
      'child-5',
    ]);

    // Parent branch is unaffected by the fork's own events.
    const parentRead = repo.readBranch(RUN_ID, ROOT_BRANCH, 10);
    expect(parentRead.map((e) => e.type)).toEqual([
      'parent-0',
      'parent-1',
      'parent-2',
      'parent-3',
      'parent-4',
      'parent-5',
    ]);
  });

  it('nested fork (fork of a fork) reads three levels correctly', () => {
    for (let tick = 0; tick <= 5; tick++) {
      repo.appendEvents([makeEvent({ tick, seq: 0, type: `root-${tick}` })]);
    }
    const child = repo.createFork(RUN_ID, ROOT_BRANCH, 3, 'child');
    repo.appendEvents([
      makeEvent({ branchId: child.id, tick: 4, seq: 0, type: 'child-4' }),
      makeEvent({ branchId: child.id, tick: 5, seq: 0, type: 'child-5' }),
      makeEvent({ branchId: child.id, tick: 6, seq: 0, type: 'child-6' }),
    ]);
    const grandchild = repo.createFork(RUN_ID, child.id, 5, 'grandchild');
    repo.appendEvents([
      makeEvent({ branchId: grandchild.id, tick: 5, seq: 0, type: 'grandchild-5' }),
      makeEvent({ branchId: grandchild.id, tick: 6, seq: 0, type: 'grandchild-6' }),
    ]);

    const read = repo.readBranch(RUN_ID, grandchild.id, 10);
    expect(read.map((e) => e.type)).toEqual([
      'root-0',
      'root-1',
      'root-2',
      // No event at tick 3: the fork cut is exclusive (root->child carries tick < 3), and this
      // test never wrote a child event for tick 3, so it is a genuine gap in the merged read.
      'child-4',
      'grandchild-5',
      'grandchild-6',
    ]);
  });

  it('phase set/get round-trips', () => {
    expect(repo.getPhase(RUN_ID, ROOT_BRANCH)).toBeNull();
    repo.setPhase(RUN_ID, ROOT_BRANCH, 2, 'thinking');
    expect(repo.getPhase(RUN_ID, ROOT_BRANCH)).toEqual({ tick: 2, phase: 'thinking' });
    repo.setPhase(RUN_ID, ROOT_BRANCH, 2, 'declared');
    expect(repo.getPhase(RUN_ID, ROOT_BRANCH)).toEqual({ tick: 2, phase: 'declared' });
  });

  it('snapshot: selects the latest snapshot at or before uptoTick', () => {
    repo.saveSnapshot(RUN_ID, ROOT_BRANCH, 0, 'world', { tick: 0 });
    repo.saveSnapshot(RUN_ID, ROOT_BRANCH, 5, 'world', { tick: 5 });
    repo.saveSnapshot(RUN_ID, ROOT_BRANCH, 10, 'world', { tick: 10 });

    expect(repo.getSnapshot(RUN_ID, ROOT_BRANCH, 'world', 7)).toEqual({
      tick: 5,
      data: { tick: 5 },
    });
    expect(repo.getSnapshot(RUN_ID, ROOT_BRANCH, 'world', 0)).toEqual({
      tick: 0,
      data: { tick: 0 },
    });
    expect(repo.getSnapshot(RUN_ID, ROOT_BRANCH, 'world', -1)).toBeNull();
    expect(repo.getSnapshot(RUN_ID, ROOT_BRANCH, 'missing', 100)).toBeNull();
  });

  it('records model calls and totals tokens across branches', () => {
    const child = repo.createFork(RUN_ID, ROOT_BRANCH, 0, 'child');
    repo.recordModelCall({
      runId: RUN_ID,
      branchId: ROOT_BRANCH,
      tick: 0,
      agent: 'zeus',
      model: 'stub',
      inputTokens: 10,
      outputTokens: 5,
      latencyMs: 1,
      promptPath: '/tmp/p1',
      responsePath: '/tmp/r1',
      status: 'ok',
      error: null,
    });
    repo.recordModelCall({
      runId: RUN_ID,
      branchId: child.id,
      tick: 1,
      agent: 'zeus',
      model: 'stub',
      inputTokens: 20,
      outputTokens: 8,
      latencyMs: 2,
      promptPath: '/tmp/p2',
      responsePath: '/tmp/r2',
      status: 'ok',
      error: null,
    });

    expect(repo.totalTokens(RUN_ID)).toBe(10 + 5 + 20 + 8);
    const calls = repo.listModelCalls(RUN_ID, ROOT_BRANCH);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.inputTokens).toBe(10);
  });

  it('maxTick is -1 when empty and tracks appended ticks', () => {
    expect(repo.maxTick(RUN_ID, ROOT_BRANCH)).toBe(-1);
    repo.appendEvents([makeEvent({ tick: 0, seq: 0, type: 'a' })]);
    repo.appendEvents([makeEvent({ tick: 3, seq: 0, type: 'b' })]);
    expect(repo.maxTick(RUN_ID, ROOT_BRANCH)).toBe(3);
  });

  it('readTick returns only events at the given tick, honouring fork boundaries', () => {
    for (let tick = 0; tick <= 5; tick++) {
      repo.appendEvents([makeEvent({ tick, seq: 0, type: `parent-${tick}` })]);
    }
    const child = repo.createFork(RUN_ID, ROOT_BRANCH, 3, 'child');
    repo.appendEvents([makeEvent({ branchId: child.id, tick: 4, seq: 0, type: 'child-4' })]);

    expect(repo.readTick(RUN_ID, child.id, 2).map((e) => e.type)).toEqual(['parent-2']);
    expect(repo.readTick(RUN_ID, child.id, 4).map((e) => e.type)).toEqual(['child-4']);
  });
});

describe('openRepository(file)', () => {
  it('uses WAL journal mode for a real file-backed database', () => {
    const dir = mkdtempSync(join(tmpdir(), 'theogony-repo-'));
    const dbPath = join(dir, 'test.db');
    const db = openDb(dbPath);
    try {
      const rows = db.pragma('journal_mode') as { journal_mode: string }[];
      expect(rows[0]?.journal_mode).toBe('wal');
    } finally {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('openRepository on a file path is usable end to end', () => {
    const dir = mkdtempSync(join(tmpdir(), 'theogony-repo-'));
    const dbPath = join(dir, 'test.db');
    const repo = openRepository(dbPath);
    try {
      repo.createRun({
        id: RUN_ID,
        createdAtTick: 0,
        scenarioId: 'triad',
        seed: 'seed-1',
        configJson: '{}',
        tokenCeiling: null,
      });
      expect(repo.getRun(RUN_ID)?.status).toBe('active');
    } finally {
      repo.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
