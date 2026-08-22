import { fileURLToPath } from 'node:url';
import type { Scenario, SimEvent } from '@theogony/core';
import { createRng } from '@theogony/core';
import { loadScenario, loadTools } from '../src/content/load.js';
import { createEngine } from '../src/engine.js';
import { createLogger } from '../src/log.js';
import type { Repository } from '../src/persistence/index.js';
import type { StubScript } from '../src/providers/stub.js';
import { createStubProvider } from '../src/providers/stub.js';

export const TRIAD_PATH = fileURLToPath(new URL('../../../scenarios/triad.json', import.meta.url));

/**
 * Seed for the golden fixture run (Spec §10) — deliberately distinct from triad.json's own
 * `seed` field, so the fixture is pinned to a seed this suite owns and controls.
 */
export const GOLDEN_SEED = 'golden-1';

export const GOLDEN_TICKS = 10;

/**
 * A scripted 10-tick run across triad.json's three gods, exercising every base tool
 * (speak, travel, smite, bless, swear-oath, send-message) at least once, plus two
 * guaranteed-failing `travel` calls (no direct connection; leaving an isolated location) so
 * the failure path is covered by the fixture too. Keyed `${agentId}@${tick}` (Task 4's
 * StubScript convention); any agent/tick not listed here idles (`fallback: 'idle'`).
 *
 * Power never reaches 0 for any agent across this script, so all three gods stay alive and
 * selected for all 10 ticks — keep it that way if you edit this (a death mid-script would
 * change attention selection for later ticks and make this comment misleading).
 */
export const GOLDEN_SCRIPT: StubScript = {
  responses: {
    'zeus@0': { toolCalls: [{ name: 'smite', args: { target: 'poseidon' } }] },
    'poseidon@0': { toolCalls: [{ name: 'travel', args: { to: 'thebes' } }] },

    'poseidon@1': { toolCalls: [{ name: 'speak', args: { message: 'The tide turns.' } }] },
    'hades@1': { toolCalls: [{ name: 'send-message', args: { to: 'zeus', body: 'Free me.' } }] },

    // Fails: olympus has no direct connection to tartarus (must route via thebes).
    'zeus@2': { toolCalls: [{ name: 'travel', args: { to: 'tartarus' } }] },
    'poseidon@2': { toolCalls: [{ name: 'bless', args: { location: 'thebes' } }] },

    // Fails: tartarus is `isolated` — outbound travel is always blocked.
    'hades@3': { toolCalls: [{ name: 'travel', args: { to: 'thebes' } }] },
    'zeus@3': {
      toolCalls: [
        { name: 'swear-oath', args: { to: 'poseidon', condition: 'alliance', penalty: 20 } },
      ],
    },

    'poseidon@4': { toolCalls: [{ name: 'smite', args: { target: 'hades' } }] },
    'zeus@4': { toolCalls: [{ name: 'speak', args: { message: 'Hear me, gods.' } }] },

    'zeus@5': { toolCalls: [{ name: 'travel', args: { to: 'thebes' } }] },
    'poseidon@5': {
      toolCalls: [{ name: 'send-message', args: { to: 'hades', body: 'Steady yourself.' } }],
    },
    'hades@5': { toolCalls: [{ name: 'bless', args: { location: 'tartarus' } }] },

    'hades@6': {
      toolCalls: [
        { name: 'swear-oath', args: { to: null, condition: 'never yield', penalty: 15 } },
      ],
    },

    'poseidon@7': { toolCalls: [{ name: 'travel', args: { to: 'olympus' } }] },
    'zeus@7': { toolCalls: [{ name: 'smite', args: { target: 'hades' } }] },
    'hades@7': { toolCalls: [{ name: 'speak', args: { message: 'The depths remember.' } }] },

    'zeus@8': { toolCalls: [{ name: 'bless', args: { location: 'olympus' } }] },
    'poseidon@8': {
      toolCalls: [
        { name: 'swear-oath', args: { to: 'hades', condition: 'return home', penalty: 5 } },
      ],
    },
    'hades@8': { toolCalls: [{ name: 'send-message', args: { to: 'poseidon', body: 'Soon.' } }] },

    // Fails again: still isolated.
    'hades@9': { toolCalls: [{ name: 'travel', args: { to: 'thebes' } }] },
    'zeus@9': { toolCalls: [{ name: 'speak', args: { message: 'Let the age turn.' } }] },
    'poseidon@9': { toolCalls: [{ name: 'smite', args: { target: 'zeus' } }] },
  },
  fallback: 'idle',
};

/** triad.json, with `seed` overridden to `GOLDEN_SEED`. */
export function goldenScenario(): Scenario {
  return { ...loadScenario(TRIAD_PATH), seed: GOLDEN_SEED };
}

/** Runs `ticks` ticks of `goldenScenario()` against `script` and returns the branch's events. */
export async function runGolden(
  repo: Repository,
  promptDir: string,
  ticks: number = GOLDEN_TICKS,
  script: StubScript = GOLDEN_SCRIPT,
): Promise<SimEvent[]> {
  const scenario = goldenScenario();
  const tools = loadTools();
  const provider = createStubProvider(script, createRng(`${GOLDEN_SEED}-provider`));

  const engine = createEngine({
    repo,
    provider,
    rng: createRng(scenario.seed),
    logger: createLogger(() => {}),
    scenario,
    tools,
    promptDir,
  });

  for (let i = 0; i < ticks; i++) {
    await engine.step();
  }

  const branch = engine.currentBranch();
  return repo.readBranch(scenario.id, branch, ticks - 1);
}
