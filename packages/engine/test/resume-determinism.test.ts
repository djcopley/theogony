import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRng } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadTools } from '../src/content/load.js';
import { createEngine } from '../src/engine.js';
import { createLogger } from '../src/log.js';
import { openRepository } from '../src/persistence/index.js';
import type { StubScript } from '../src/providers/stub.js';
import { createStubProvider } from '../src/providers/stub.js';
import { GOLDEN_SCRIPT, GOLDEN_SEED, goldenScenario } from './golden-fixture.js';
import { serializeEvents } from './support.js';

const TOTAL_TICKS = 15;
const SPLIT_AT = 10;

/**
 * Spec §6.2: an engine recreated from a file-backed db (simulating a process restart)
 * resumes deterministically. Compares an uninterrupted 15-tick run against a run split as
 * 10 ticks, a full close (repo + engine dropped), a brand-new `openRepository`/`createEngine`
 * pair over the SAME file, and 5 more ticks.
 */
describe('§6.2: recreating the engine from a file-backed db resumes deterministically', () => {
  let tmpRoot: string;

  beforeEach(() => {
    tmpRoot = mkdtempSync(join(tmpdir(), 'theogony-resume-'));
  });

  afterEach(() => {
    rmSync(tmpRoot, { recursive: true, force: true });
  });

  it('15 ticks straight == 10 ticks, close, reopen a fresh engine, 5 more', async () => {
    const scenario = goldenScenario();
    const tools = loadTools();

    // --- Run A: 15 ticks in one uninterrupted session, in-memory. ---
    const repoA = openRepository(':memory:');
    const promptDirA = join(tmpRoot, 'prompts-a');
    const engineA = createEngine({
      repo: repoA,
      provider: createStubProviderFor(GOLDEN_SCRIPT),
      rng: createRng(scenario.seed),
      logger: createLogger(() => {}),
      scenario,
      tools,
      promptDir: promptDirA,
    });
    for (let i = 0; i < TOTAL_TICKS; i++) {
      await engineA.step();
    }
    const eventsA = repoA.readBranch(scenario.id, engineA.currentBranch(), TOTAL_TICKS - 1);
    repoA.close();

    // --- Run B: 10 ticks, close EVERYTHING, reopen a FRESH engine on the same file, 5 more. ---
    const dbPath = join(tmpRoot, 'run-b.sqlite3');
    const promptDirB = join(tmpRoot, 'prompts-b');

    let repoB = openRepository(dbPath);
    let engineB = createEngine({
      repo: repoB,
      provider: createStubProviderFor(GOLDEN_SCRIPT),
      rng: createRng(scenario.seed),
      logger: createLogger(() => {}),
      scenario,
      tools,
      promptDir: promptDirB,
    });
    for (let i = 0; i < SPLIT_AT; i++) {
      await engineB.step();
    }
    repoB.close();

    // Fresh process simulation: brand-new Repository + Engine over the same file.
    repoB = openRepository(dbPath);
    engineB = createEngine({
      repo: repoB,
      provider: createStubProviderFor(GOLDEN_SCRIPT),
      rng: createRng(scenario.seed),
      logger: createLogger(() => {}),
      scenario,
      tools,
      promptDir: promptDirB,
    });
    for (let i = SPLIT_AT; i < TOTAL_TICKS; i++) {
      await engineB.step();
    }
    const eventsB = repoB.readBranch(scenario.id, engineB.currentBranch(), TOTAL_TICKS - 1);
    repoB.close();

    expect(serializeEvents(eventsB)).toBe(serializeEvents(eventsA));
  });
});

function createStubProviderFor(script: StubScript) {
  return createStubProvider(script, createRng(`${GOLDEN_SEED}-provider`));
}
