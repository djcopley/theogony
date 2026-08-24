import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ScenarioSchema, createRng } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadScenario, loadTools } from '../src/content/load.js';
import { createEngine } from '../src/engine.js';
import { createLogger } from '../src/log.js';
import { openRepository } from '../src/persistence/index.js';
import type { Repository } from '../src/persistence/index.js';
import { createStubProvider } from '../src/providers/stub.js';

const OLYMPUS_PATH = fileURLToPath(new URL('../../../scenarios/olympus.json', import.meta.url));

/** Runs `ticks` stub ticks of olympus.json against a fresh in-memory repo, returning every
 * `action.declared`/`action.resolved` event's type+actor+tick — a small, order-sensitive
 * fingerprint good enough to compare two runs for determinism without dragging along every
 * hidden bookkeeping event. */
async function runTicks(ticks: number, seed?: string) {
  const repo = openRepository(':memory:');
  const promptDir = mkdtempSync(join(tmpdir(), 'theogony-olympus-'));
  try {
    const scenario = loadScenario(OLYMPUS_PATH);
    const effective = seed ? { ...scenario, seed } : scenario;
    const tools = loadTools();
    const provider = createStubProvider({ responses: {}, fallback: 'idle' }, createRng('noise'));
    const engine = createEngine({
      repo,
      provider,
      rng: createRng(effective.seed),
      logger: createLogger(() => {}),
      scenario: effective,
      tools,
      promptDir,
    });

    for (let i = 0; i < ticks; i++) {
      await engine.step();
    }

    const branch = engine.currentBranch();
    const events = repo.readBranch(effective.id, branch, ticks - 1);
    return events.map((e) => ({ type: e.type, actor: e.actor, tick: e.tick, seq: e.seq }));
  } finally {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  }
}

describe('olympus.json: schema + engine integration', () => {
  it('parses cleanly against ScenarioSchema', () => {
    const scenario = loadScenario(OLYMPUS_PATH);
    expect(() => ScenarioSchema.parse(scenario)).not.toThrow();
    expect(scenario.agents).toHaveLength(9);
    expect(Object.keys(scenario.locations).sort()).toEqual(
      ['aegean', 'delphi', 'eleusis', 'olympus', 'parthenon', 'tartarus', 'thebes'].sort(),
    );
  });

  it('grants forge only to hephaestus, and the six base tools to everyone', () => {
    const scenario = loadScenario(OLYMPUS_PATH);
    const base = ['speak', 'travel', 'smite', 'bless', 'swear-oath', 'send-message'];
    for (const persona of scenario.agents) {
      for (const tool of base) {
        expect(persona.tools).toContain(tool);
      }
      if (persona.name === 'Hephaestus') {
        expect(persona.tools).toContain('forge');
      } else {
        expect(persona.tools).not.toContain('forge');
      }
    }
  });

  let repo: Repository;
  let promptDir: string;

  beforeEach(() => {
    repo = openRepository(':memory:');
    promptDir = mkdtempSync(join(tmpdir(), 'theogony-olympus-'));
  });

  afterEach(() => {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('runs 5 stub ticks clean', async () => {
    const scenario = loadScenario(OLYMPUS_PATH);
    const tools = loadTools();
    const provider = createStubProvider({ responses: {}, fallback: 'idle' }, createRng('noise'));
    const engine = createEngine({
      repo,
      provider,
      rng: createRng(scenario.seed),
      logger: createLogger(() => {}),
      scenario,
      tools,
      promptDir,
    });

    for (let i = 0; i < 5; i++) {
      await engine.step();
    }

    const status = engine.status();
    expect(status.runStatus).toBe('active');
    expect(status.phase).toBe('narrated');
    expect(status.tick).toBe(4);

    const branch = engine.currentBranch();
    const events = repo.readBranch(scenario.id, branch, 4);
    expect(events.length).toBeGreaterThan(0);
    const errored = events.filter((e) => e.type === 'action.resolved').map((e) => e.payload);
    expect(errored.every((p) => (p as { outcome?: string }).outcome !== 'error')).toBe(true);
  });

  it('two identical-seed runs produce identical event logs', async () => {
    const a = await runTicks(5);
    const b = await runTicks(5);
    expect(a).toEqual(b);
  });
});
