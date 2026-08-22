import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RunId, Scenario, SimEvent } from '@theogony/core';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAssembler } from '../src/assemble/assembler.js';
import { loadScenario, loadTools } from '../src/content/load.js';
import type { Repository } from '../src/persistence/index.js';
import { openRepository } from '../src/persistence/index.js';
import {
  PROJECTIONS,
  beliefsProjection,
  divergenceProjection,
  projectAt,
  trustProjection,
  worldProjection,
  worshipProjection,
} from '../src/projections/registry.js';
import { GOLDEN_TICKS, TRIAD_PATH, goldenScenario, runGolden } from './golden-fixture.js';

fc.configureGlobal({ seed: 424_242, numRuns: 20 });

describe('PROJECTIONS registry', () => {
  it('lists world, beliefs, trust, worship, divergence', () => {
    expect(PROJECTIONS.map((p) => p.name).sort()).toEqual(
      ['beliefs', 'divergence', 'trust', 'world', 'worship'].sort(),
    );
  });
});

describe('projectAt (Spec §A4.2)', () => {
  let repo: Repository;
  let promptDir: string;
  let runId: RunId;
  let branch: string;
  let scenario: Scenario;

  beforeEach(async () => {
    repo = openRepository(':memory:');
    promptDir = mkdtempSync(join(tmpdir(), 'theogony-proj-'));
    scenario = goldenScenario();
    runId = scenario.id;
    // 20 ticks: exactly enough to cross the machine's snapshot cadence (writes at tick 19) once,
    // so both the "no snapshot yet" and "resume from snapshot" paths of projectAt get exercised.
    await runGolden(repo, promptDir, 20);
    branch = `${runId}-root`;
  });

  afterEach(() => {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('writes world/trust/worship snapshots at the cadence tick (19), not before', () => {
    expect(repo.getSnapshot(runId, branch, 'world', 18)).toBeNull();
    expect(repo.getSnapshot(runId, branch, 'trust', 18)).toBeNull();
    expect(repo.getSnapshot(runId, branch, 'worship', 18)).toBeNull();

    const worldSnap = repo.getSnapshot(runId, branch, 'world', 19);
    const trustSnap = repo.getSnapshot(runId, branch, 'trust', 19);
    const worshipSnap = repo.getSnapshot(runId, branch, 'worship', 19);
    expect(worldSnap?.tick).toBe(19);
    expect(trustSnap?.tick).toBe(19);
    expect(worshipSnap?.tick).toBe(19);
  });

  it('does not write a beliefs or divergence snapshot (non-snapshottable)', () => {
    expect(repo.getSnapshot(runId, branch, 'beliefs', 19)).toBeNull();
    expect(repo.getSnapshot(runId, branch, 'divergence', 19)).toBeNull();
  });

  it('world/trust/worship: snapshot-accelerated projectAt equals a from-scratch fold, property test over random ticks', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 19 }), (tick) => {
        const events = repo.readBranch(runId, branch, tick);

        const worldAccel = projectAt(repo, scenario, runId, branch, tick, worldProjection);
        const worldScratch = worldProjection.project(scenario, events);
        expect(worldAccel).toEqual(worldScratch);

        const trustAccel = projectAt(repo, scenario, runId, branch, tick, trustProjection);
        const trustScratch = trustProjection.project(scenario, events);
        expect(trustAccel).toEqual(trustScratch);

        const worshipAccel = projectAt(repo, scenario, runId, branch, tick, worshipProjection);
        const worshipScratch = worshipProjection.project(scenario, events);
        expect(worshipAccel).toEqual(worshipScratch);
      }),
    );
  });

  it('beliefs/divergence: projectAt (no fold — always from scratch) matches project() directly', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 19 }), (tick) => {
        const events = repo.readBranch(runId, branch, tick);
        expect(projectAt(repo, scenario, runId, branch, tick, beliefsProjection)).toEqual(
          beliefsProjection.project(scenario, events),
        );
        expect(projectAt(repo, scenario, runId, branch, tick, divergenceProjection)).toEqual(
          divergenceProjection.project(scenario, events),
        );
      }),
    );
  });

  it('trust actually changed from the seed by tick 19 (snapshot content is non-trivial)', () => {
    const trust = projectAt(repo, scenario, runId, branch, 19, trustProjection);
    const seed = loadScenario(TRIAD_PATH).trust;
    expect(trust.trust).not.toEqual(seed);
  });
});

describe('projectAt backfill over a run with no snapshots (Spec §A4.2)', () => {
  let repo: Repository;
  let promptDir: string;
  let runId: RunId;
  let branch: string;
  let scenario: Scenario;

  beforeEach(async () => {
    repo = openRepository(':memory:');
    promptDir = mkdtempSync(join(tmpdir(), 'theogony-backfill-'));
    scenario = goldenScenario();
    runId = scenario.id;
    // GOLDEN_TICKS (10) never crosses the 20-tick snapshot cadence, so this run's `snapshots`
    // table is entirely empty — exactly the "older fixture run, pre-Task-11" case backfill must
    // handle: a brand-new projection reading over history that was never snapshotted for it.
    await runGolden(repo, promptDir, GOLDEN_TICKS);
    branch = `${runId}-root`;
  });

  afterEach(() => {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('has no snapshots at all', () => {
    for (const name of ['world', 'trust', 'worship']) {
      expect(repo.getSnapshot(runId, branch, name, GOLDEN_TICKS - 1)).toBeNull();
    }
  });

  it('projectAt still equals a from-scratch fold for every projection, at every tick', () => {
    for (const tick of [0, 3, 7, GOLDEN_TICKS - 1]) {
      const events = repo.readBranch(runId, branch, tick);
      for (const def of PROJECTIONS) {
        expect(projectAt(repo, scenario, runId, branch, tick, def)).toEqual(
          def.project(scenario, events),
        );
      }
    }
  });
});

describe('assembler trust wiring (Task 11)', () => {
  let repo: Repository;
  let scenario: Scenario;
  const BRANCH = 'branch-1';

  function ev(overrides: Partial<SimEvent> & Pick<SimEvent, 'type' | 'tick' | 'seq'>): SimEvent {
    return {
      runId: scenario.id,
      branchId: BRANCH,
      actor: null,
      target: null,
      location: null,
      visibility: { kind: 'public' },
      payload: {},
      intervention: false,
      ...overrides,
    };
  }

  beforeEach(() => {
    repo = openRepository(':memory:');
    scenario = loadScenario(TRIAD_PATH);
    repo.createRun({
      id: scenario.id,
      createdAtTick: 0,
      scenarioId: scenario.id,
      seed: scenario.seed,
      configJson: JSON.stringify(scenario),
      tokenCeiling: null,
    });
    repo.createBranch({
      id: BRANCH,
      runId: scenario.id,
      parentBranchId: null,
      forkTick: 0,
      name: 'root',
    });
  });

  afterEach(() => {
    repo.close();
  });

  it('an assembler wired with projectAt-backed trust reflects trust movement over the log, not just the static seed', () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
      trust: (agent, tick) =>
        projectAt(repo, scenario, scenario.id, BRANCH, tick, trustProjection).trust[agent] ?? {},
    });

    const before = assembler.assemble('poseidon', 0).derived;
    expect(before).toContain(`zeus: ${scenario.trust.poseidon?.zeus}`);

    repo.appendEvents([
      ev({
        type: 'power.changed',
        tick: 0,
        seq: 0,
        actor: 'zeus',
        target: 'poseidon',
        payload: { agent: 'poseidon', delta: -8, reason: 'smitten' },
      }),
    ]);

    const after = assembler.assemble('poseidon', 1).derived;
    const expected = (scenario.trust.poseidon?.zeus ?? 0) - 0.4;
    expect(after).toContain(`zeus: ${expected}`);
    expect(after).not.toBe(before);
  });

  it('an intervention-flagged event does not move the assembler-visible trust', () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
      trust: (agent, tick) =>
        projectAt(repo, scenario, scenario.id, BRANCH, tick, trustProjection).trust[agent] ?? {},
    });

    repo.appendEvents([
      ev({
        type: 'power.changed',
        tick: 0,
        seq: 0,
        actor: 'zeus',
        target: 'poseidon',
        payload: { agent: 'poseidon', delta: -8, reason: 'smitten' },
        intervention: true,
      }),
    ]);

    const after = assembler.assemble('poseidon', 1).derived;
    expect(after).toContain(`zeus: ${scenario.trust.poseidon?.zeus}`);
  });
});
