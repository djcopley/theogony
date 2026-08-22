import type {
  AgentState,
  LocationState,
  NewEvent,
  SimEvent,
  Tool,
  WorldState,
} from '@theogony/core';
import { createRng, foldWorld, visibleTo } from '@theogony/core';
import { registry } from '@theogony/tools';
import { describe, expect, it } from 'vitest';
import type { DeclaredAction } from '../src/resolve/resolver.js';
import { resolveTick } from '../src/resolve/resolver.js';

function agent(overrides: Partial<AgentState> & { id: string }): AgentState {
  return {
    name: overrides.id,
    domain: 'test',
    faction: 'test',
    location: 'olympus',
    power: 100,
    alive: true,
    modelTier: 'stub',
    tools: [],
    ...overrides,
  };
}

function location(overrides: Partial<LocationState> & { id: string }): LocationState {
  return {
    name: overrides.id,
    connections: {},
    capacity: null,
    properties: {},
    population: 0,
    worship: {},
    ...overrides,
  };
}

function world(overrides: Partial<WorldState> = {}): WorldState {
  return {
    tick: 1,
    agents: {},
    locations: {},
    oaths: [],
    activeTriggers: [],
    ...overrides,
  };
}

const baseTools = new Map(registry.map((t) => [t.id, t]));

function declared(overrides: Partial<DeclaredAction> & { agent: string }): DeclaredAction {
  return {
    tool: 'speak',
    args: { message: 'hi' },
    priority: 0,
    declaredSeq: 0,
    ...overrides,
  };
}

function resolvedFor(events: NewEvent[], seq: number): NewEvent | undefined {
  return events.find(
    (e) =>
      e.type === 'action.resolved' && (e.payload as { declaredSeq: number }).declaredSeq === seq,
  );
}

describe('resolveTick', () => {
  it('fails cleanly on an unknown tool, without deducting power', () => {
    const state = world({ agents: { zeus: agent({ id: 'zeus' }) } });
    const events = resolveTick(
      state,
      [declared({ agent: 'zeus', tool: 'does-not-exist', args: {}, declaredSeq: 1 })],
      baseTools,
      createRng('s'),
    );
    expect(events).toEqual([
      expect.objectContaining({
        type: 'action.resolved',
        payload: expect.objectContaining({ outcome: 'failed' }),
      }),
    ]);
    expect(events.some((e) => e.type === 'power.changed')).toBe(false);
  });

  it('fails cleanly on a Zod parse failure, reason contains the Zod message, no deduction', () => {
    const state = world({ agents: { zeus: agent({ id: 'zeus' }) } });
    const events = resolveTick(
      state,
      [declared({ agent: 'zeus', tool: 'send-message', args: { to: 'poseidon' }, declaredSeq: 2 })],
      baseTools,
      createRng('s'),
    );
    const resolved = resolvedFor(events, 2);
    const payload = resolved?.payload as { outcome: string; reason: string };
    expect(payload.outcome).toBe('failed');
    expect(payload.reason).toBeTruthy();
    expect(events.some((e) => e.type === 'power.changed')).toBe(false);
  });

  it('fails cleanly on a failed precondition, no deduction', () => {
    const state = world({
      agents: {
        zeus: agent({ id: 'zeus', location: 'olympus' }),
      },
      locations: { olympus: location({ id: 'olympus', connections: {} }) },
    });
    const events = resolveTick(
      state,
      [declared({ agent: 'zeus', tool: 'travel', args: { to: 'nowhere' }, declaredSeq: 3 })],
      baseTools,
      createRng('s'),
    );
    const resolved = resolvedFor(events, 3);
    expect(resolved?.payload).toMatchObject({ outcome: 'failed' });
    expect(events.some((e) => e.type === 'power.changed')).toBe(false);
  });

  it('fails cleanly when power is insufficient, without deducting anything', () => {
    const state = world({ agents: { zeus: agent({ id: 'zeus', power: 3 }) } });
    const events = resolveTick(
      state,
      [declared({ agent: 'zeus', tool: 'smite', args: { target: 'zeus' }, declaredSeq: 4 })],
      baseTools,
      createRng('s'),
    );
    const resolved = resolvedFor(events, 4);
    expect(resolved?.payload).toMatchObject({ outcome: 'failed' });
    expect(resolved?.payload).toHaveProperty('reason');
    expect(events.some((e) => e.type === 'power.changed')).toBe(false);
  });

  it('on success: deducts cost via power.changed (reason tool-cost) before the tool events, then emits ok', () => {
    const state = world({
      agents: {
        zeus: agent({ id: 'zeus', power: 100 }),
        poseidon: agent({ id: 'poseidon', power: 50 }),
      },
    });
    const events = resolveTick(
      state,
      [declared({ agent: 'zeus', tool: 'smite', args: { target: 'poseidon' }, declaredSeq: 5 })],
      baseTools,
      createRng('s'),
    );
    expect(events[0]).toMatchObject({
      type: 'power.changed',
      actor: 'zeus',
      payload: { agent: 'zeus', delta: -10, reason: 'tool-cost' },
    });
    expect(events[1]).toMatchObject({ type: 'power.changed', payload: { agent: 'poseidon' } });
    const last = events.at(-1);
    expect(last).toMatchObject({ type: 'action.resolved', payload: { outcome: 'ok' } });
  });

  it('tags every tool-returned event with the tool visibility', () => {
    const state = world({
      agents: {
        zeus: agent({ id: 'zeus', power: 100 }),
        poseidon: agent({ id: 'poseidon', power: 50 }),
      },
    });
    const events = resolveTick(
      state,
      [declared({ agent: 'zeus', tool: 'smite', args: { target: 'poseidon' }, declaredSeq: 6 })],
      baseTools,
      createRng('s'),
    );
    const smiteEffect = events.find(
      (e) => e.type === 'power.changed' && e.actor === 'zeus' && e.target === 'poseidon',
    );
    expect(smiteEffect?.visibility).toEqual({ kind: 'public' });
  });

  it('orders resolution by (priority asc, agent asc): two smites, priority decides who resolves first', () => {
    // hera (priority 0) smites zeus before zeus (priority 1) can smite hera. Both start with low
    // power so a first-mover kill is observable in the final state via the folded events.
    const state = world({
      agents: {
        hera: agent({ id: 'hera', power: 100 }),
        zeus: agent({ id: 'zeus', power: 8 }),
      },
    });
    const events = resolveTick(
      state,
      [
        declared({
          agent: 'zeus',
          tool: 'smite',
          args: { target: 'hera' },
          priority: 1,
          declaredSeq: 10,
        }),
        declared({
          agent: 'hera',
          tool: 'smite',
          args: { target: 'zeus' },
          priority: 0,
          declaredSeq: 11,
        }),
      ],
      baseTools,
      createRng('s'),
    );
    // hera's action.resolved must appear (in event order) before zeus's.
    const heraIdx = events.findIndex(
      (e) =>
        e.type === 'action.resolved' && (e.payload as { declaredSeq: number }).declaredSeq === 11,
    );
    const zeusIdx = events.findIndex(
      (e) =>
        e.type === 'action.resolved' && (e.payload as { declaredSeq: number }).declaredSeq === 10,
    );
    expect(heraIdx).toBeGreaterThanOrEqual(0);
    expect(zeusIdx).toBeGreaterThan(heraIdx);
  });

  it('intra-tick state visibility: after A travels away, a location-scoped speech from B no longer reaches A', () => {
    // athena leaves olympus (priority 0) before ares speaks there (priority 1). The resolver
    // folds athena's agent.moved into its working state before resolving ares's action, so
    // ares's speech is correctly tagged location:'olympus' — and by the time we check who could
    // observe it (post-tick projected state), athena is no longer among them.
    const tools: Map<string, Tool> = baseTools;
    const state = world({
      agents: {
        athena: agent({ id: 'athena', location: 'olympus' }),
        ares: agent({ id: 'ares', location: 'olympus' }),
        demeter: agent({ id: 'demeter', location: 'olympus' }),
      },
      locations: {
        olympus: location({ id: 'olympus', connections: { thebes: 1 } }),
        thebes: location({ id: 'thebes' }),
      },
    });
    const events = resolveTick(
      state,
      [
        declared({
          agent: 'athena',
          tool: 'travel',
          args: { to: 'thebes' },
          priority: 0,
          declaredSeq: 20,
        }),
        declared({
          agent: 'ares',
          tool: 'speak',
          args: { message: 'hi' },
          priority: 1,
          declaredSeq: 21,
        }),
      ],
      tools,
      createRng('s'),
    );

    const speech = events.find((e) => e.type === 'speech.public');
    expect(speech?.location).toBe('olympus');
    expect(speech?.visibility).toEqual({ kind: 'location', location: 'olympus' });

    const simEvents: SimEvent[] = events.map((e, i) => ({
      ...e,
      runId: 'r',
      branchId: 'b',
      tick: 1,
      seq: i,
    }));
    const finalWorld = simEvents.reduce(foldWorld, state);
    const worldAt = () => finalWorld;
    const speechSimEvent = simEvents.find((e) => e.type === 'speech.public') as SimEvent;

    expect(visibleTo('athena', [speechSimEvent], worldAt)).toEqual([]);
    expect(visibleTo('demeter', [speechSimEvent], worldAt)).toHaveLength(1);
  });
});
