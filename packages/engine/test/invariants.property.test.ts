import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Scenario, SimEvent, WorldState } from '@theogony/core';
import { ScenarioSchema, createRng, projectWorld, visibleTo } from '@theogony/core';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadTools } from '../src/content/load.js';
import { createEngine } from '../src/engine.js';
import { createLogger } from '../src/log.js';
import { openRepository } from '../src/persistence/index.js';
import type { Repository } from '../src/persistence/index.js';
import type { StubScript } from '../src/providers/stub.js';
import { createStubProvider } from '../src/providers/stub.js';

// Fixed seed: the property suite itself must be deterministic (no flaky CI runs).
fc.configureGlobal({ seed: 1_337_042, numRuns: 15 });

const AGENT_IDS = ['alpha', 'beta', 'gamma'] as const;
const LOCATION_IDS = ['agora'] as const;
const TOOL_NAMES = ['speak', 'travel', 'smite', 'bless', 'swear-oath', 'send-message'] as const;
type ToolName = (typeof TOOL_NAMES)[number];
const TICKS = 20;

/**
 * Deliberately LOW starting power (a `smite` already costs the caster 10): within `TICKS`
 * ticks of mostly-random actions, some agent's power is very likely to be driven to/through 0 by
 * `smite` damage, so invariant (a) (no negative power) actually gets exercised, not just
 * vacuously satisfied because nobody ever gets close to 0. Single, connectionless location
 * (`agora`) so `travel` always fails too — free extra failure-path coverage.
 */
function propertyScenario(): Scenario {
  return ScenarioSchema.parse({
    id: 'prop-base',
    name: 'Property Test Base',
    seed: 'prop-base-seed',
    agents: AGENT_IDS.map((name) => ({
      name,
      domain: 'test',
      faction: 'test',
      prompt: `You are ${name}.`,
      tools: [...TOOL_NAMES],
      modelTier: 'stub',
      icon: '*',
      startingPower: 12,
      startingTrust: {},
      startingLocation: 'agora',
    })),
    locations: {
      agora: { name: 'Agora', connections: {}, capacity: null, properties: {}, population: 0 },
    },
    trust: {},
    propheciesInFlight: [],
    maxConcurrentAgents: AGENT_IDS.length,
    tokenCeiling: null,
    agentsPerTick: AGENT_IDS.length,
  });
}

// --- Arbitrary: arbitrary scripts over legal tool names, with a mix of legal (schema-valid)
// and garbage (schema-invalid) args, so both the success and the resolver-failure paths get
// exercised. ---

function legalArgsArb(tool: ToolName): fc.Arbitrary<Record<string, unknown>> {
  switch (tool) {
    case 'speak':
      return fc.record({ message: fc.string({ maxLength: 12 }) });
    case 'travel':
      return fc.record({ to: fc.constantFrom<string>(...LOCATION_IDS) });
    case 'smite':
      return fc.record({ target: fc.constantFrom<string>(...AGENT_IDS) });
    case 'bless':
      return fc.record({ location: fc.constantFrom<string>(...LOCATION_IDS) });
    case 'swear-oath':
      return fc.record({
        to: fc.option(fc.constantFrom<string>(...AGENT_IDS), { nil: null }),
        condition: fc.string({ maxLength: 8 }),
        penalty: fc.integer({ min: 0, max: 20 }),
      });
    case 'send-message':
      return fc.record({
        to: fc.constantFrom<string>(...AGENT_IDS),
        body: fc.string({ maxLength: 12 }),
      });
  }
}

/** Deliberately-malformed args: exercises `tool.argsSchema.safeParse` failure in the resolver. */
const garbageArgsArb: fc.Arbitrary<Record<string, unknown>> = fc.dictionary(
  fc.constantFrom('to', 'target', 'location', 'message', 'body', 'bogus'),
  fc.oneof(fc.integer(), fc.boolean(), fc.constant(null), fc.string({ maxLength: 4 })),
  { maxKeys: 3 },
);

const declaredActionArb: fc.Arbitrary<{ tool: ToolName; args: Record<string, unknown> }> = fc
  .constantFrom(...TOOL_NAMES)
  .chain((tool) =>
    fc.record({
      tool: fc.constant(tool),
      args: fc.oneof(
        { arbitrary: legalArgsArb(tool), weight: 3 },
        { arbitrary: garbageArgsArb, weight: 1 },
      ),
    }),
  );

/** One agent's per-tick outcome: a declared action, or idle (absent key -> fallback 'idle'). */
const agentTickArb = fc.option(declaredActionArb, { nil: undefined });

const scriptArb: fc.Arbitrary<StubScript> = fc
  .array(fc.tuple(agentTickArb, agentTickArb, agentTickArb), {
    minLength: TICKS,
    maxLength: TICKS,
  })
  .map((byTick) => {
    const responses: StubScript['responses'] = {};
    byTick.forEach((agentsThisTick, tick) => {
      agentsThisTick.forEach((action, agentIdx) => {
        if (action) {
          const agentId = AGENT_IDS[agentIdx] as string;
          responses[`${agentId}@${tick}`] = {
            toolCalls: [{ name: action.tool, args: action.args }],
          };
        }
      });
    });
    return { responses, fallback: 'idle' };
  });

// --- Invariant checks (Spec §10) ---

function assertOrdered(events: SimEvent[]): void {
  for (let i = 1; i < events.length; i++) {
    const prev = events[i - 1] as SimEvent;
    const cur = events[i] as SimEvent;
    const prevAfterCur = cur.tick < prev.tick || (cur.tick === prev.tick && cur.seq <= prev.seq);
    expect(prevAfterCur, `event ${i} not strictly ordered after event ${i - 1}`).toBe(false);
  }
}

function assertNoNegativePower(scenario: Scenario, events: SimEvent[]): void {
  for (let tick = 0; tick < TICKS; tick++) {
    const world = projectWorld(
      scenario,
      events.filter((e) => e.tick <= tick),
    );
    for (const agent of Object.values(world.agents)) {
      expect(agent.power, `${agent.id} power negative at tick ${tick}`).toBeGreaterThanOrEqual(0);
    }
  }
}

function assertProjectWorldIdempotent(scenario: Scenario, events: SimEvent[]): void {
  const first = projectWorld(scenario, events);
  const second = projectWorld(scenario, events);
  expect(second).toEqual(first);
}

function assertVisibility(scenario: Scenario, events: SimEvent[]): void {
  const worldCache = new Map<number, WorldState>();
  const worldAt = (tick: number): WorldState => {
    let w = worldCache.get(tick);
    if (!w) {
      w = projectWorld(
        scenario,
        events.filter((e) => e.tick <= tick),
      );
      worldCache.set(tick, w);
    }
    return w;
  };
  const visibleByAgent = new Map(
    AGENT_IDS.map((agent) => [agent, visibleTo(agent, events, worldAt)] as const),
  );

  for (const ev of events) {
    if (ev.visibility.kind === 'hidden') {
      for (const agent of AGENT_IDS) {
        const visible = visibleByAgent.get(agent) as SimEvent[];
        expect(visible.includes(ev), `hidden event visible to ${agent}`).toBe(false);
      }
    } else if (ev.visibility.kind === 'private') {
      const listed = new Set(ev.visibility.agents);
      for (const agent of AGENT_IDS) {
        if (agent === ev.actor || listed.has(agent)) {
          continue;
        }
        const visible = visibleByAgent.get(agent) as SimEvent[];
        expect(visible.includes(ev), `private event visible to non-listed ${agent}`).toBe(false);
      }
    } else if (ev.visibility.kind === 'location') {
      for (const agent of AGENT_IDS) {
        if (agent === ev.actor) {
          continue;
        }
        const atLocation = worldAt(ev.tick).agents[agent]?.location === ev.visibility.location;
        const visible = visibleByAgent.get(agent) as SimEvent[];
        expect(
          visible.includes(ev),
          `location event visibility mismatch for ${agent} at tick ${ev.tick}`,
        ).toBe(atLocation);
      }
    }
  }
}

describe('determinism invariants (fast-check, Spec §10)', () => {
  let repo: Repository;
  let promptDir: string;

  beforeEach(() => {
    repo = openRepository(':memory:');
    promptDir = mkdtempSync(join(tmpdir(), 'theogony-prop-'));
  });

  afterEach(() => {
    repo.close();
    rmSync(promptDir, { recursive: true, force: true });
  });

  it('hold across arbitrary scripted runs: no negative power, strict ordering, idempotent ' +
    'projection, and visibility honours privacy/location', async () => {
    await fc.assert(
      fc.asyncProperty(fc.nat(1_000_000_000), scriptArb, async (seedSalt, script) => {
        const tools = loadTools();
        const scenario: Scenario = {
          ...propertyScenario(),
          id: `prop-${seedSalt}`,
          seed: `prop-${seedSalt}`,
        };
        const provider = createStubProvider(script, createRng(`prop-provider-${seedSalt}`));

        const engine = createEngine({
          repo,
          provider,
          rng: createRng(scenario.seed),
          logger: createLogger(() => {}),
          scenario,
          tools,
          promptDir,
        });

        for (let i = 0; i < TICKS; i++) {
          await engine.step();
        }

        const events = repo.readBranch(scenario.id, engine.currentBranch(), TICKS - 1);

        assertOrdered(events);
        assertNoNegativePower(scenario, events);
        assertProjectWorldIdempotent(scenario, events);
        assertVisibility(scenario, events);
      }),
    );
  }, 30_000);
});
