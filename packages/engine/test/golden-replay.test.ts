import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openRepository } from '../src/persistence/index.js';
import type { Repository } from '../src/persistence/index.js';
import { runGolden } from './golden-fixture.js';
import { serializeEvents } from './support.js';

const FIXTURE_PATH = fileURLToPath(new URL('./fixtures/golden-triad.jsonl', import.meta.url));

/**
 * Golden replay (Spec §10) — the highest-value test in this suite: pins the engine's exact
 * event-log output for a fixed scenario/seed/script, so any future change that alters
 * behaviour (intentionally or not) is forced to show up as a diff here, not discovered in
 * production. Regenerate the fixture with `npx tsx packages/engine/scripts/regen-golden.ts`
 * only after confirming a diff is an intentional behaviour change.
 */
describe('golden replay (Spec §10)', () => {
  let repo: Repository;
  let promptDir: string;

  beforeEach(() => {
    repo = openRepository(':memory:');
    promptDir = mkdtempSync(join(tmpdir(), 'theogony-golden-'));
  });

  afterEach(() => {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('reproduces the committed fixture byte-for-byte', async () => {
    const events = await runGolden(repo, promptDir);
    const actual = serializeEvents(events);
    const expected = readFileSync(FIXTURE_PATH, 'utf-8');
    expect(actual).toBe(expected);
  });

  it('two independent runs of the same script/seed are byte-identical to each other', async () => {
    const repo2 = openRepository(':memory:');
    const promptDir2 = mkdtempSync(join(tmpdir(), 'theogony-golden-'));
    try {
      const eventsA = await runGolden(repo, promptDir);
      const eventsB = await runGolden(repo2, promptDir2);
      expect(serializeEvents(eventsB)).toBe(serializeEvents(eventsA));
    } finally {
      repo2.close();
      rmSync(promptDir2, { recursive: true, force: true });
    }
  });

  it('carries no wall-clock-bearing fields', async () => {
    const events = await runGolden(repo, promptDir);
    // SimEvent's schema is `.strict()` with a fixed field set (no timestamp field exists),
    // but the payload is an open `Record<string, unknown>` a future tool could smuggle
    // wall-clock data into — scan for that too, defensively.
    for (const ev of events) {
      const keys = Object.keys(ev.payload);
      for (const key of keys) {
        expect(key).not.toMatch(/timestamp|createdat|wallclock|^now$|elapsedms/i);
      }
    }
  });

  it('includes at least one failed action (the scripted travel failures)', async () => {
    const events = await runGolden(repo, promptDir);
    const failures = events.filter(
      (e) =>
        e.type === 'action.resolved' && (e.payload as { outcome: string }).outcome === 'failed',
    );
    expect(failures.length).toBeGreaterThan(0);
  });
});
