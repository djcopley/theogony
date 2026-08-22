/**
 * Regenerates `packages/engine/test/fixtures/golden-triad.jsonl` (Spec §10, golden replay).
 *
 * Run (from the repo root): `npx tsx packages/engine/scripts/regen-golden.ts`
 *
 * Only run this deliberately, after an INTENTIONAL change to engine/tool behaviour —
 * `golden-replay.test.ts` asserts the committed fixture is byte-identical to a fresh run of
 * `runGolden`, so an unreviewed regen silently launders a determinism regression into the
 * fixture. Review the resulting diff before committing it.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openRepository } from '../src/persistence/index.js';
import { runGolden } from '../test/golden-fixture.js';
import { serializeEvents } from '../test/support.js';

async function main(): Promise<void> {
  const repo = openRepository(':memory:');
  const promptDir = mkdtempSync(join(tmpdir(), 'theogony-golden-regen-'));
  try {
    const events = await runGolden(repo, promptDir);
    const jsonl = serializeEvents(events);
    const outPath = fileURLToPath(new URL('../test/fixtures/golden-triad.jsonl', import.meta.url));
    mkdirSync(dirname(outPath), { recursive: true });
    writeFileSync(outPath, jsonl);
    process.stdout.write(`wrote ${outPath} (${events.length} events)\n`);
  } finally {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exitCode = 1;
});
