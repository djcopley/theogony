import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRng } from '@theogony/core';
import { projectWorld } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadScenario, loadTools } from '../src/content/load.js';
import { createEngine } from '../src/engine.js';
import { createLogger } from '../src/log.js';
import { openRepository } from '../src/persistence/index.js';
import type { Repository } from '../src/persistence/index.js';
import { createStubProvider } from '../src/providers/stub.js';

const TRIAD_PATH = fileURLToPath(new URL('../../../scenarios/triad.json', import.meta.url));

describe('triad.json: full engine integration', () => {
  let repo: Repository;
  let promptDir: string;

  beforeEach(() => {
    repo = openRepository(':memory:');
    promptDir = mkdtempSync(join(tmpdir(), 'theogony-triad-'));
  });

  afterEach(() => {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('resolves 3 ticks — Zeus smites Poseidon, Poseidon travels to Thebes, Hades idles — via the real resolver', async () => {
    const scenario = loadScenario(TRIAD_PATH);
    const tools = loadTools();

    // Tick 0: zeus smites poseidon; poseidon and hades idle.
    // Tick 1: poseidon travels to thebes; zeus and hades idle.
    // Tick 2: everyone idles.
    const provider = createStubProvider(
      {
        responses: {
          'zeus@0': { toolCalls: [{ name: 'smite', args: { target: 'poseidon' } }] },
          'poseidon@1': { toolCalls: [{ name: 'travel', args: { to: 'thebes' } }] },
        },
        fallback: 'idle',
      },
      createRng('provider-noise'),
    );

    const engine = createEngine({
      repo,
      provider,
      rng: createRng(scenario.seed),
      logger: createLogger(() => {}),
      scenario,
      tools,
      promptDir,
    });

    await engine.step();
    await engine.step();
    await engine.step();

    const branch = engine.currentBranch();
    const events = repo.readBranch(scenario.id, branch, 2);
    const world = projectWorld(scenario, events);

    // The resolution RNG stream is forked per-tick off the top-level scenario seed
    // (`rng.fork('resolve:0')`), independent of think-phase randomness — replicate that
    // derivation to compute the exact smite damage deterministically, without hardcoding it.
    const resolveTick0Rng = createRng(scenario.seed).fork('resolve:0');
    const smiteDamage = 5 + resolveTick0Rng.int(6);

    // Task 10: thebes (population 1000) now runs the mortal sim every tick. Tick 0: poseidon is
    // still at olympus during tick 0's mortals phase (his `travel` doesn't resolve until tick 1),
    // so nobody is present/acting at thebes — no worship forms, no worship income. Tick 1:
    // poseidon's travel resolves before the mortals phase runs, so he's present at thebes for
    // tick 1's mortals phase onward; being the only god ever worshiped there, his drifted share
    // is 1.0 (normalize's single-entrant case) for both tick 1 and tick 2. Population grows 1%/
    // tick (no `fertility` property on thebes, so the multiplier is 1): 1000 -> 1010 (tick 0) ->
    // 1020 (tick 1) -> 1030 (tick 2); worship->power uses each tick's own post-growth population,
    // so poseidon gains floor(1.0*1020/500)=2 at tick 1 and floor(1.0*1030/500)=2 at tick 2.
    const thebesWorshipIncome = 2 + 2;

    expect(world.agents.zeus).toMatchObject({ power: 100 - 10, location: 'olympus', alive: true });
    expect(world.agents.poseidon).toMatchObject({
      power: 90 - smiteDamage - 1 + thebesWorshipIncome,
      location: 'thebes',
      alive: true,
    });
    expect(world.agents.hades).toMatchObject({ power: 85, location: 'tartarus', alive: true });

    const resolvedOutcomes = events
      .filter((e) => e.type === 'action.resolved')
      .map((e) => (e.payload as { outcome: string }).outcome);
    expect(resolvedOutcomes.every((o) => o === 'ok')).toBe(true);

    const finalStatus = engine.status();
    expect(finalStatus.phase).toBe('narrated');
    expect(finalStatus.tick).toBe(2);
  });
});
