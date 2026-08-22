import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRng } from '@theogony/core';
import {
  assertNoApiKey,
  createEngine,
  createLogger,
  createProvider,
  loadScenario,
  loadTools,
  openRepository,
} from '@theogony/engine';

/** `pnpm sim <scenario> [--ticks N] [--provider stub|subscription]` (Task 12): a headless runner
 * that boots an in-memory Engine and steps it `ticks` times, printing one structured summary
 * line per tick to stdout. Lives in `packages/server` (not `packages/engine`) because
 * `packages/engine/src` is under biome's `noConsole` rule (structured-logger-only) — this CLI is
 * allowed to `console.log` directly. */

assertNoApiKey(process.env);

interface Args {
  scenario: string;
  ticks: number;
  provider: 'stub' | 'subscription';
}

function parseArgs(argv: string[]): Args {
  const positional = argv.filter((a) => !a.startsWith('--'));
  const scenario = positional[0];
  if (!scenario) {
    throw new Error('usage: sim <scenario> [--ticks N] [--provider stub|subscription]');
  }

  let ticks = 20;
  let provider: 'stub' | 'subscription' = 'stub';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--ticks') {
      const raw = argv[i + 1];
      ticks = raw ? Number(raw) : ticks;
      i++;
    } else if (argv[i] === '--provider') {
      const raw = argv[i + 1];
      if (raw === 'stub' || raw === 'subscription') {
        provider = raw;
      }
      i++;
    }
  }
  return { scenario, ticks, provider };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
  const scenarioPath = join(repoRoot, 'scenarios', `${args.scenario}.json`);
  const scenario = loadScenario(scenarioPath);
  const tools = loadTools();
  const rng = createRng(scenario.seed);
  const provider = createProvider({ kind: args.provider }, rng);
  const logger = createLogger(() => {});
  const promptDir = mkdtempSync(join(tmpdir(), 'theogony-sim-'));
  const repo = openRepository(':memory:');

  const engine = createEngine({ repo, provider, rng, logger, scenario, tools, promptDir });

  console.log(
    `sim: ${scenario.name} (${scenario.id}) provider=${args.provider} ticks=${args.ticks}`,
  );

  for (let i = 0; i < args.ticks; i++) {
    await engine.step();
    const status = engine.status();
    const branch = engine.currentBranch();
    const tickEvents = repo.readTick(scenario.id, branch, status.tick);
    const declared = tickEvents.filter((e) => e.type === 'action.declared').length;
    const resolved = tickEvents.filter((e) => e.type === 'action.resolved').length;
    console.log(
      `tick=${status.tick} phase=${status.phase} runStatus=${status.runStatus}${status.stalledCause ? ` stalledCause=${status.stalledCause}` : ''} declared=${declared} resolved=${resolved}`,
    );
    if (status.runStatus === 'stalled' || status.runStatus === 'paused') {
      break;
    }
  }

  const finalStatus = engine.status();
  console.log(
    `sim done: tick=${finalStatus.tick} phase=${finalStatus.phase} runStatus=${finalStatus.runStatus}`,
  );
  repo.close();
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
