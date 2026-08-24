import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertNoApiKey } from '@theogony/engine';
import { createHttpApp } from './http.js';
import { RunManager } from './runs.js';
import { attachWs } from './ws.js';

// Spec §A2.1: this MUST run before anything else touches the process environment or boots a
// provider — see `assertNoApiKey`'s doc comment (`@theogony/engine/providers/registry.ts`).
assertNoApiKey(process.env);

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const PORT = Number(process.env.THEOGONY_PORT ?? 8080);

export function boot(): ReturnType<typeof createServer> {
  const runManager = new RunManager({
    runsDir: join(REPO_ROOT, 'runs'),
    promptDir: join(REPO_ROOT, 'runs', 'prompts'),
    scenariosDir: join(REPO_ROOT, 'scenarios'),
  });

  // Overridable so `pnpm start` (or a test) can point the server at a console build that
  // isn't `packages/console/dist` — e.g. serve-console.test.ts's throwaway fake dist.
  const consoleDistDir =
    process.env.THEOGONY_CONSOLE_DIST ?? join(REPO_ROOT, 'packages', 'console', 'dist');

  const app = createHttpApp({
    runManager,
    promptDir: join(REPO_ROOT, 'runs', 'prompts'),
    scenariosDir: join(REPO_ROOT, 'scenarios'),
    fateCardsPath: join(REPO_ROOT, 'scenarios', 'fate-cards.json'),
    consoleDistDir,
  });

  const server = createServer(app);
  attachWs(server, runManager);

  server.listen(PORT, () => {
    console.log(`theogony server listening on :${PORT}`);
  });

  return server;
}

// Only boot when run directly (not when imported for tests).
const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  boot();
}
