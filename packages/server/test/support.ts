import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHttpApp } from '../src/http.js';
import { RunManager } from '../src/runs.js';

export const SCENARIOS_DIR = fileURLToPath(new URL('../../../scenarios/', import.meta.url));
export const FATE_CARDS_PATH = join(SCENARIOS_DIR, 'fate-cards.json');

export interface TestHarness {
  app: ReturnType<typeof createHttpApp>;
  runManager: RunManager;
  runsDir: string;
  promptDir: string;
  cleanup: () => void;
}

/** Builds a fresh `RunManager` + Express app over throwaway tmp dirs, pointed at the repo's real
 * `scenarios/` (read-only content, safe to share across tests). */
export function makeHarness(): TestHarness {
  const runsDir = mkdtempSync(join(tmpdir(), 'theogony-runs-'));
  const promptDir = mkdtempSync(join(tmpdir(), 'theogony-prompts-'));
  const runManager = new RunManager({ runsDir, promptDir, scenariosDir: SCENARIOS_DIR });
  const app = createHttpApp({
    runManager,
    promptDir,
    scenariosDir: SCENARIOS_DIR,
    fateCardsPath: FATE_CARDS_PATH,
  });
  return {
    app,
    runManager,
    runsDir,
    promptDir,
    cleanup: () => {
      rmSync(runsDir, { recursive: true, force: true });
      rmSync(promptDir, { recursive: true, force: true });
    },
  };
}
