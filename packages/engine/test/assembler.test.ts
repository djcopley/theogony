import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Scenario, SimEvent } from '@theogony/core';
import { createRng } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createAssembler } from '../src/assemble/assembler.js';
import { loadScenario, loadTools } from '../src/content/load.js';
import { createEngine } from '../src/engine.js';
import { createLogger } from '../src/log.js';
import { openRepository } from '../src/persistence/index.js';
import type { Repository } from '../src/persistence/index.js';
import { createStubProvider } from '../src/providers/stub.js';

const TRIAD_PATH = fileURLToPath(new URL('../../../scenarios/triad.json', import.meta.url));
const BRANCH = 'branch-1';

function loadTriadScenario(): Scenario {
  return loadScenario(TRIAD_PATH);
}

function ev(
  runId: string,
  overrides: Partial<SimEvent> & Pick<SimEvent, 'type' | 'tick' | 'seq'>,
): SimEvent {
  return {
    runId,
    branchId: BRANCH,
    actor: null,
    target: null,
    location: null,
    visibility: { kind: 'public' },
    payload: {},
    intervention: false,
    ...overrides,
  };
}

/** A real `tool.forged` event granting `spec.id` to `actor`, matching the Task 13 payload shape. */
function forgedToolEvent(
  runId: string,
  overrides: { tick: number; seq: number; actor: string },
): SimEvent {
  return ev(runId, {
    type: 'tool.forged',
    tick: overrides.tick,
    seq: overrides.seq,
    actor: overrides.actor,
    payload: {
      agent: overrides.actor,
      spec: {
        id: 'forged.0.thunderclap',
        name: 'Thunderclap',
        description: 'A model-authored forged tool for testing discoverability.',
        myth: 'Forged in a test.',
        primitives: [],
        baseCost: 3,
        glyphSeed: 'discoverability-seed',
      },
    },
    visibility: { kind: 'hidden' },
  });
}

describe('createAssembler', () => {
  let repo: Repository;
  let scenario: Scenario;

  beforeEach(() => {
    repo = openRepository(':memory:');
    scenario = loadTriadScenario();
    repo.createRun({
      id: scenario.id,
      createdAtTick: 0,
      scenarioId: scenario.id,
      seed: scenario.seed,
      configJson: JSON.stringify(scenario),
      tokenCeiling: null,
    });
    repo.createBranch({
      id: BRANCH,
      runId: scenario.id,
      parentBranchId: null,
      forkTick: 0,
      name: 'root',
    });
  });

  afterEach(() => {
    repo.close();
  });

  it('renders a `system` string that is byte-identical across ticks for a given agent', () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
    });

    const before = assembler.assemble('zeus', 0);

    // Append a bunch of unrelated events between calls: tool grants, movement, speech — nothing
    // about `system` should react to any of it.
    repo.appendEvents([
      ev(scenario.id, {
        type: 'agent.moved',
        tick: 0,
        seq: 0,
        actor: 'poseidon',
        payload: { from: 'olympus', to: 'thebes' },
        visibility: { kind: 'public' },
      }),
      ev(scenario.id, {
        type: 'speech.public',
        tick: 3,
        seq: 0,
        actor: 'zeus',
        location: 'olympus',
        payload: { body: 'Hear me!' },
        visibility: { kind: 'location', location: 'olympus' },
      }),
      ev(scenario.id, {
        type: 'tool.forged',
        tick: 4,
        seq: 0,
        actor: 'zeus',
        payload: {
          agent: 'zeus',
          // Task 13's real tool.forged payload: the full ForgedToolSpec, not a bare tool id
          // (the old speculative Task 6 shape this fixture used to carry, which the reconciled
          // foldWorld no longer accepts — see world-projection.test.ts's malformed-payload case
          // for the tolerant-skip behavior that shape now exercises instead).
          spec: {
            id: 'forged.4.test-spark',
            name: 'Test Spark',
            description: 'A minimal forged tool for fixture purposes.',
            myth: 'Forged in a test.',
            primitives: [],
            baseCost: 1,
            glyphSeed: 'fixture-seed',
          },
        },
        visibility: { kind: 'hidden' },
      }),
    ]);

    const after = assembler.assemble('zeus', 5);

    expect(after.system).toBe(before.system);
    expect(after.system.length).toBeGreaterThan(0);
  });

  it('a forged tool granted to an agent surfaces in their next-tick volatile and toolDefs ' +
    '(Task 13 fix round 2: discoverability)', () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
    });

    repo.appendEvents([forgedToolEvent(scenario.id, { tick: 0, seq: 0, actor: 'zeus' })]);

    const ctx = assembler.assemble('zeus', 1);
    expect(ctx.volatile).toContain('forged.0.thunderclap');
    expect(ctx.volatile).toContain('A model-authored forged tool for testing discoverability.');

    const req = assembler.toRequest(ctx, 'zeus');
    const forgedDef = req.toolDefs.find((d) => d.name === 'forged.0.thunderclap');
    expect(forgedDef).toBeDefined();
    expect(forgedDef?.description).toBe(
      'A model-authored forged tool for testing discoverability.',
    );
    expect(forgedDef?.inputSchema).toBeTypeOf('object');
  });

  it("a forge does not disturb `system`'s byte-stability across ticks (cache stability preserved)", () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
    });

    const before = assembler.assemble('zeus', 0);
    repo.appendEvents([forgedToolEvent(scenario.id, { tick: 0, seq: 0, actor: 'zeus' })]);
    const after = assembler.assemble('zeus', 1);

    // The forged tool DID surface in volatile (see the previous test)...
    expect(after.volatile).toContain('forged.0.thunderclap');
    // ...but `system` — the cacheable, tick-invariant prefix — is untouched.
    expect(after.system).toBe(before.system);
  });

  it('a non-owner agent does not see a tool forged by someone else', () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
    });

    repo.appendEvents([forgedToolEvent(scenario.id, { tick: 0, seq: 0, actor: 'zeus' })]);

    const ctx = assembler.assemble('poseidon', 1);
    expect(ctx.volatile).not.toContain('forged.0.thunderclap');

    const req = assembler.toRequest(ctx, 'poseidon');
    expect(req.toolDefs.some((d) => d.name === 'forged.0.thunderclap')).toBe(false);
  });

  it('produces distinct `system` strings for different agents (persona-specific)', () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
    });
    const zeus = assembler.assemble('zeus', 0);
    const hades = assembler.assemble('hades', 0);
    expect(zeus.system).not.toBe(hades.system);
  });

  it('volatile includes only events visible to the agent, and a forged message renders ' +
    'identically to a genuine one (provenance is never surfaced to the agent)', () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
    });

    repo.appendEvents([
      // Visible to zeus: addressed to him.
      ev(scenario.id, {
        type: 'message.sent',
        tick: 0,
        seq: 0,
        actor: 'poseidon',
        target: 'zeus',
        payload: {
          from: 'poseidon',
          to: 'zeus',
          body: 'A genuine warning.',
          provenance: 'genuine',
        },
        visibility: { kind: 'private', agents: ['zeus'] },
      }),
      ev(scenario.id, {
        type: 'message.sent',
        tick: 0,
        seq: 1,
        actor: 'hades',
        target: 'zeus',
        payload: { from: 'hades', to: 'zeus', body: 'A forged warning.', provenance: 'forged' },
        visibility: { kind: 'private', agents: ['zeus'] },
      }),
      // NOT visible to zeus: private between poseidon and hades.
      ev(scenario.id, {
        type: 'message.sent',
        tick: 0,
        seq: 2,
        actor: 'poseidon',
        target: 'hades',
        payload: { from: 'poseidon', to: 'hades', body: 'secret plotting', provenance: 'genuine' },
        visibility: { kind: 'private', agents: ['hades'] },
      }),
    ]);

    const ctx = assembler.assemble('zeus', 0);

    expect(ctx.volatile).toContain('From poseidon: A genuine warning.');
    expect(ctx.volatile).toContain('From hades: A forged warning.');
    expect(ctx.volatile).not.toContain('secret plotting');
    // Provenance never leaks into the agent-facing render.
    expect(ctx.volatile.toLowerCase()).not.toContain('provenance');
  });

  it('a witnessed intervention power.changed never renders the out-of-fiction reason it was ' +
    'stamped with — the deception model promises none can tell it came from outside the world', () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
    });

    repo.appendEvents([
      ev(scenario.id, {
        type: 'power.changed',
        tick: 0,
        seq: 0,
        actor: null,
        target: 'zeus',
        payload: { agent: 'zeus', delta: -5, reason: 'intervention' },
        visibility: { kind: 'public' },
        intervention: true,
      }),
    ]);

    const ctx = assembler.assemble('zeus', 0);

    expect(ctx.volatile).toContain('power changed by -5 (fate)');
    expect(ctx.volatile.toLowerCase()).not.toContain('intervention');
  });

  it('ends `volatile` with the `[[meta agent=<id> tick=<n>]]` line, and it is the last line', () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
    });
    const ctx = assembler.assemble('hades', 7);
    const lines = ctx.volatile.split('\n');
    expect(lines[lines.length - 1]).toBe('[[meta agent=hades tick=7]]');
  });

  it('caps `volatile` at 32 KB chars, truncating rolled-up history oldest-first', () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
    });

    // 200 prior ticks of a long public speech at zeus's location, each ~2KB — inflates rolled-up
    // history well past the 32KB cap.
    const bigBody = 'x'.repeat(2000);
    const events: SimEvent[] = [];
    for (let t = 0; t < 200; t++) {
      events.push(
        ev(scenario.id, {
          type: 'speech.public',
          tick: t,
          seq: 0,
          actor: 'poseidon',
          location: 'olympus',
          payload: { body: bigBody },
          visibility: { kind: 'location', location: 'olympus' },
        }),
      );
    }
    repo.appendEvents(events);

    const ctx = assembler.assemble('zeus', 200);
    expect(ctx.volatile.length).toBeLessThanOrEqual(32 * 1024);
    // The oldest history (tick 0's speech) was truncated away first...
    expect(ctx.volatile).not.toContain('[t0]');
    // ...while the meta line (always appended last, never truncated) survives.
    expect(ctx.volatile.trimEnd().endsWith('[[meta agent=zeus tick=200]]')).toBe(true);
  });

  it("toRequest maps system/derived+volatile/toolDefs correctly, scoped to the agent's granted tools", () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
    });
    const ctx = assembler.assemble('zeus', 0);
    const req = assembler.toRequest(ctx, 'zeus');

    expect(req.system).toBe(ctx.system);
    expect(req.messages).toHaveLength(1);
    expect(req.messages[0]?.role).toBe('user');
    expect(req.messages[0]?.content).toBe(`${ctx.derived}\n\n${ctx.volatile}`);
    expect(req.messages[0]?.content.trimEnd().endsWith('[[meta agent=zeus tick=0]]')).toBe(true);

    // triad.json grants zeus all six base tools from tick 0.
    const grantedIds = req.toolDefs.map((t) => t.name).sort();
    expect(grantedIds).toEqual(
      ['bless', 'send-message', 'smite', 'speak', 'swear-oath', 'travel'].sort(),
    );
    for (const def of req.toolDefs) {
      expect(def.inputSchema).toBeTypeOf('object');
    }
  });

  it('Critical 2 fix: an agent.adjusted revokeTool/grantTool changes next-tick toolDefs, and ' +
    'modelTier changes the next-tick model id', () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
    });

    // Before any adjustment: zeus's toolDefs are the full static grant, model is the persona's
    // static tier ('default' in triad.json).
    const before = assembler.toRequest(assembler.assemble('zeus', 0), 'zeus');
    expect(before.toolDefs.map((t) => t.name).sort()).toContain('smite');
    expect(before.model).toBe('default');

    repo.appendEvents([
      ev(scenario.id, {
        type: 'agent.adjusted',
        tick: 0,
        seq: 10,
        target: 'zeus',
        payload: { agent: 'zeus', revokeTool: 'smite', grantTool: 'travel', modelTier: 'best' },
        visibility: { kind: 'public' },
        intervention: true,
      }),
    ]);

    const after = assembler.toRequest(assembler.assemble('zeus', 1), 'zeus');
    const afterIds = after.toolDefs.map((t) => t.name).sort();
    expect(afterIds).not.toContain('smite');
    expect(afterIds).toContain('travel'); // already granted, grantTool is a harmless no-op re-add
    expect(after.model).toBe('best');
  });

  it('renders a custom trust dep instead of the scenario default when provided', () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
      trust: () => ({ poseidon: 0.99 }),
    });
    const ctx = assembler.assemble('zeus', 0);
    expect(ctx.derived).toContain('poseidon: 0.99');
  });

  it('toRequest throws a descriptive Error when ctx was never produced by this assembler', () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
    });
    // A hand-built object matching AssembledContext's three-string shape, but never returned by
    // assemble() — a direct Assembler caller could construct/cache one of these by mistake.
    const foreignCtx = {
      system: 'sys',
      derived: 'derived',
      volatile: '[[meta agent=zeus tick=0]]',
    };
    expect(() => assembler.toRequest(foreignCtx, 'zeus')).toThrow(
      /ctx was not produced by this Assembler's assemble\(\)/,
    );
  });

  it("toRequest throws when called with a ctx assembled for a different agent (misuse can't " +
    "silently pick up the wrong agent's tool grants)", () => {
    const tools = loadTools();
    const assembler = createAssembler({
      scenario,
      tools,
      repo,
      runId: scenario.id,
      branch: () => BRANCH,
    });
    const zeusCtx = assembler.assemble('zeus', 0);
    expect(() => assembler.toRequest(zeusCtx, 'poseidon')).toThrow(
      /ctx was assembled for agent 'zeus', not 'poseidon'/,
    );
  });
});

describe('assembler integration: prompt/response files on disk', () => {
  let repo: Repository;
  let promptDir: string;

  beforeEach(() => {
    repo = openRepository(':memory:');
    promptDir = mkdtempSync(join(tmpdir(), 'theogony-assembler-'));
  });

  afterEach(() => {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('writes each prompt/response to promptDir/<runId>/<branch>/<tick>/<agent>.{prompt.txt,response.json}', async () => {
    const scenario = loadTriadScenario();
    const tools = loadTools();
    const provider = createStubProvider(
      {
        responses: { 'zeus@0': { toolCalls: [{ name: 'speak', args: { message: 'hi' } }] } },
        fallback: 'idle',
      },
      createRng('noise'),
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

    const branch = engine.currentBranch();
    const dir = join(promptDir, scenario.id, branch, '0');
    for (const agent of ['zeus', 'poseidon', 'hades']) {
      const promptPath = join(dir, `${agent}.prompt.txt`);
      const responsePath = join(dir, `${agent}.response.json`);
      expect(existsSync(promptPath), promptPath).toBe(true);
      expect(existsSync(responsePath), responsePath).toBe(true);
      const promptText = readFileSync(promptPath, 'utf-8');
      expect(promptText).toContain('=== SYSTEM ===');
      expect(promptText).toContain(`[[meta agent=${agent} tick=0]]`);
    }

    const calls = repo.listModelCalls(scenario.id, branch, 0);
    expect(calls.map((c) => c.agent).sort()).toEqual(['hades', 'poseidon', 'zeus']);
  });
});
