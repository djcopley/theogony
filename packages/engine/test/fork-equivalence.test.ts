import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRng } from '@theogony/core';
import type { SimEvent } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadTools } from '../src/content/load.js';
import { createEngine } from '../src/engine.js';
import { createLogger } from '../src/log.js';
import { openRepository } from '../src/persistence/index.js';
import type { Repository } from '../src/persistence/index.js';
import type { StubScript } from '../src/providers/stub.js';
import { createStubProvider } from '../src/providers/stub.js';
import { GOLDEN_SCRIPT, GOLDEN_SEED, goldenScenario } from './golden-fixture.js';
import { serializeEventsIgnoringBranch, ticksInRange } from './support.js';

const FORK_TICK = 3;
const TOTAL_TICKS = 10; // tick indices 0..9 — Spec §10's "run to 10".

/**
 * Fork equivalence (Spec §10).
 *
 * How fork + useBranch + resume interact (read from `machine.ts`/`repository.ts` before
 * touching this file): `engine.fork(atTick, name)` only inserts a new `branches` row — it
 * does NOT seed `tick_state` for the new branch. So the first `step()` calls against a freshly
 * forked branch start again from `tick: 0`. That is safe, not a bug: `Repository.readTick`
 * resolves a branch's ancestry chain, so for any tick below the fork point the "new" branch's
 * `readTick` transparently returns the PARENT's already-persisted rows. Each of those catch-up
 * `step()` calls finds every phase event already `alreadyEntered` (via that same chain lookup)
 * and appends nothing new — only `tick_state` for the child branch advances. Only once `tick`
 * reaches the fork point does the child branch have zero rows of its own, so `step()` starts
 * doing real (and potentially divergent) work there. Net effect: to run a forked branch, call
 * `step()` the same number of times you would for a from-scratch run to the same tick — the
 * pre-fork ticks are just fast no-ops.
 *
 * Both tests below reuse ONE `Engine`/`TickMachine` instance across both branches for the
 * equivalence case (switching with `useBranch`), since resolution and provider responses are
 * branch-independent (keyed by `${agent}@${tick}`, not by branch). The divergence case instead
 * builds a SECOND `Engine` instance over the SAME `Repository`, pointed at the fork with a
 * modified provider script — the pattern the brief calls out as fine when running two branches
 * needs two engines.
 */
describe('fork equivalence (Spec §10)', () => {
  let repo: Repository;
  let promptDir: string;

  beforeEach(() => {
    repo = openRepository(':memory:');
    promptDir = mkdtempSync(join(tmpdir(), 'theogony-fork-'));
  });

  afterEach(() => {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('branches replayed with the SAME script produce identical logs from the fork tick on', async () => {
    const scenario = goldenScenario();
    const tools = loadTools();
    const provider = createStubProvider(GOLDEN_SCRIPT, createRng(`${GOLDEN_SEED}-provider`));

    const engine = createEngine({
      repo,
      provider,
      rng: createRng(scenario.seed),
      logger: createLogger(() => {}),
      scenario,
      tools,
      promptDir,
    });

    for (let i = 0; i < 6; i++) {
      await engine.step();
    }
    const rootBranch = engine.currentBranch();

    const forkId = engine.fork(FORK_TICK, 'fe');
    expect(forkId).not.toBe(rootBranch);

    // Finish the parent branch to tick 9.
    for (let i = 6; i < TOTAL_TICKS; i++) {
      await engine.step();
    }

    // Run the fork to tick 9 too, on the SAME engine/provider/rng.
    engine.useBranch(forkId);
    for (let i = 0; i < TOTAL_TICKS; i++) {
      await engine.step();
    }

    const parentEvents = repo.readBranch(scenario.id, rootBranch, TOTAL_TICKS - 1);
    const childEvents = repo.readBranch(scenario.id, forkId, TOTAL_TICKS - 1);

    // Below the fork tick the two branches read through the identical shared parent chain, so
    // this is definitionally true — asserted anyway for rigor.
    expect(serializeEventsIgnoringBranch(ticksInRange(parentEvents, 0, FORK_TICK - 1))).toBe(
      serializeEventsIgnoringBranch(ticksInRange(childEvents, 0, FORK_TICK - 1)),
    );

    // The real assertion: identically-scripted, INDEPENDENTLY resolved post-fork ticks match.
    expect(
      serializeEventsIgnoringBranch(ticksInRange(parentEvents, FORK_TICK, TOTAL_TICKS - 1)),
    ).toBe(serializeEventsIgnoringBranch(ticksInRange(childEvents, FORK_TICK, TOTAL_TICKS - 1)));
  });

  it('a changed stub response on the child diverges from the fork tick on; the parent stays byte-unchanged', async () => {
    const scenario = goldenScenario();
    const tools = loadTools();
    const provider = createStubProvider(GOLDEN_SCRIPT, createRng(`${GOLDEN_SEED}-provider`));

    const engine = createEngine({
      repo,
      provider,
      rng: createRng(scenario.seed),
      logger: createLogger(() => {}),
      scenario,
      tools,
      promptDir,
    });

    for (let i = 0; i < 6; i++) {
      await engine.step();
    }
    const rootBranch = engine.currentBranch();
    const forkId = engine.fork(FORK_TICK, 'fe-divergent');

    for (let i = 6; i < TOTAL_TICKS; i++) {
      await engine.step();
    }
    const parentBefore = serializeEventsIgnoringBranch(
      repo.readBranch(scenario.id, rootBranch, TOTAL_TICKS - 1),
    );

    // One changed response, at tick 4 (one tick after the fork point): poseidon smites zeus
    // instead of hades. A fresh Engine over the same repo, pointed at the fork.
    const divergentScript: StubScript = {
      responses: {
        ...GOLDEN_SCRIPT.responses,
        'poseidon@4': { toolCalls: [{ name: 'smite', args: { target: 'zeus' } }] },
      },
      fallback: GOLDEN_SCRIPT.fallback,
    };

    const childEngine = createEngine({
      repo,
      provider: createStubProvider(divergentScript, createRng(`${GOLDEN_SEED}-provider`)),
      rng: createRng(scenario.seed),
      logger: createLogger(() => {}),
      scenario,
      tools,
      promptDir,
    });
    childEngine.useBranch(forkId);
    for (let i = 0; i < TOTAL_TICKS; i++) {
      await childEngine.step();
    }

    const childEvents = repo.readBranch(scenario.id, forkId, TOTAL_TICKS - 1);
    const parentEvents = repo.readBranch(scenario.id, rootBranch, TOTAL_TICKS - 1);

    // Identical for the fork tick itself (tick 3) — the change is at tick 4.
    expect(serializeEventsIgnoringBranch(ticksInRange(parentEvents, 0, FORK_TICK))).toBe(
      serializeEventsIgnoringBranch(ticksInRange(childEvents, 0, FORK_TICK)),
    );

    // Diverges from tick 4 on.
    expect(
      serializeEventsIgnoringBranch(ticksInRange(parentEvents, FORK_TICK + 1, TOTAL_TICKS - 1)),
    ).not.toBe(
      serializeEventsIgnoringBranch(ticksInRange(childEvents, FORK_TICK + 1, TOTAL_TICKS - 1)),
    );
    assertSmiteTarget(childEvents, 4, 'zeus');
    assertSmiteTarget(parentEvents, 4, 'hades');

    // The parent branch's own log is untouched by anything done on the fork/child engine.
    const parentAfter = serializeEventsIgnoringBranch(
      repo.readBranch(scenario.id, rootBranch, TOTAL_TICKS - 1),
    );
    expect(parentAfter).toBe(parentBefore);
  });
});

function assertSmiteTarget(events: SimEvent[], tick: number, expectedTarget: string): void {
  const declared = events.find(
    (e) => e.tick === tick && e.type === 'action.declared' && e.actor === 'poseidon',
  );
  expect(declared).toBeDefined();
  expect((declared?.payload as { args: { target: string } }).args.target).toBe(expectedTarget);
}
