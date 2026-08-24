import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHttpApp } from '../src/http.js';
import { RunManager } from '../src/runs.js';
import { FATE_CARDS_PATH, SCENARIOS_DIR } from './support.js';

/* Task 21 final integration: `pnpm start` serves the built console at `/`. `consoleDistDir` is
   an injectable option on `createHttpApp` (not a hardcoded path), so this test builds a tiny
   fake dist in a tmp dir rather than depending on a real `pnpm build` having run first. */

describe('serving the built console', () => {
  let distDir: string;
  let runsDir: string;
  let promptDir: string;

  beforeEach(() => {
    distDir = mkdtempSync(join(tmpdir(), 'theogony-dist-'));
    runsDir = mkdtempSync(join(tmpdir(), 'theogony-runs-'));
    promptDir = mkdtempSync(join(tmpdir(), 'theogony-prompts-'));
  });

  afterEach(() => {
    rmSync(distDir, { recursive: true, force: true });
    rmSync(runsDir, { recursive: true, force: true });
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('GET / returns the app shell HTML when dist exists', async () => {
    writeFileSync(
      join(distDir, 'index.html'),
      '<!doctype html><html><head><title>Theogony</title></head><body><div id="root"></div></body></html>',
    );
    const runManager = new RunManager({ runsDir, promptDir, scenariosDir: SCENARIOS_DIR });
    const app = createHttpApp({
      runManager,
      promptDir,
      scenariosDir: SCENARIOS_DIR,
      fateCardsPath: FATE_CARDS_PATH,
      consoleDistDir: distDir,
    });

    const res = await request(app).get('/').expect(200);
    expect(res.type).toBe('text/html');
    expect(res.text).toContain('<div id="root"></div>');

    // A plain API route still works alongside the static mount.
    await request(app).get('/api/runs').expect(200);
  });

  it('GET / 404s when no dist has been built', async () => {
    const runManager = new RunManager({ runsDir, promptDir, scenariosDir: SCENARIOS_DIR });
    const app = createHttpApp({
      runManager,
      promptDir,
      scenariosDir: SCENARIOS_DIR,
      fateCardsPath: FATE_CARDS_PATH,
      consoleDistDir: join(distDir, 'does-not-exist'),
    });

    await request(app).get('/').expect(404);
  });
});
