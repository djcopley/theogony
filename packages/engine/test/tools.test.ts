import type { AgentState, LocationState, WorldState } from '@theogony/core';
import { createRng } from '@theogony/core';
import {
  blessTool,
  sendMessageTool,
  smiteTool,
  speakTool,
  swearOathTool,
  travelTool,
} from '@theogony/tools';
import { describe, expect, it } from 'vitest';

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
    tick: 3,
    agents: {},
    locations: {},
    oaths: [],
    activeTriggers: [],
    ...overrides,
  };
}

const rng = createRng('tools-test');

describe('speak', () => {
  it('costs 0 and always passes its precondition', () => {
    const state = world({ agents: { zeus: agent({ id: 'zeus' }) } });
    expect(speakTool.cost(state, 'zeus', { message: 'hi' })).toBe(0);
    expect(speakTool.precondition(state, 'zeus', { message: 'hi' })).toEqual({ ok: true });
  });

  it('emits speech.public with the speaker location', () => {
    const state = world({ agents: { zeus: agent({ id: 'zeus', location: 'olympus' }) } });
    const events = speakTool.resolve(state, 'zeus', { message: 'hail' }, rng);
    expect(events).toEqual([
      expect.objectContaining({
        type: 'speech.public',
        actor: 'zeus',
        location: 'olympus',
        payload: { body: 'hail' },
      }),
    ]);
  });

  it('is location-scoped unless the location amplifies speech', () => {
    const state = world({
      agents: { zeus: agent({ id: 'zeus', location: 'agora' }) },
      locations: { agora: location({ id: 'agora' }) },
    });
    expect(speakTool.visibility(state, 'zeus', { message: 'hi' }, [])).toEqual({
      kind: 'location',
      location: 'agora',
    });

    const amplified = world({
      agents: { zeus: agent({ id: 'zeus', location: 'agora' }) },
      locations: { agora: location({ id: 'agora', properties: { publicSpeech: true } }) },
    });
    expect(speakTool.visibility(amplified, 'zeus', { message: 'hi' }, [])).toEqual({
      kind: 'public',
    });
  });
});

describe('travel', () => {
  const olympus = location({ id: 'olympus', connections: { thebes: 1 } });
  const thebes = location({ id: 'thebes', connections: { olympus: 1 } });
  const tartarus = location({
    id: 'tartarus',
    connections: { thebes: 2 },
    properties: { isolated: true },
  });

  it('costs connection cost times the origin travelCostMultiplier', () => {
    const state = world({
      agents: { poseidon: agent({ id: 'poseidon', location: 'olympus' }) },
      locations: {
        olympus: location({
          id: 'olympus',
          connections: { thebes: 1 },
          properties: { travelCostMultiplier: 3 },
        }),
        thebes,
      },
    });
    expect(travelTool.cost(state, 'poseidon', { to: 'thebes' })).toBe(3);
  });

  it('defaults the multiplier to 1 when absent', () => {
    const state = world({
      agents: { poseidon: agent({ id: 'poseidon', location: 'olympus' }) },
      locations: { olympus, thebes },
    });
    expect(travelTool.cost(state, 'poseidon', { to: 'thebes' })).toBe(1);
  });

  it('fails when there is no connection from the current location', () => {
    const state = world({
      agents: { poseidon: agent({ id: 'poseidon', location: 'olympus' }) },
      locations: { olympus, tartarus },
    });
    const result = travelTool.precondition(state, 'poseidon', { to: 'tartarus' });
    expect(result.ok).toBe(false);
  });

  it('fails when the destination is at capacity', () => {
    const state = world({
      agents: {
        poseidon: agent({ id: 'poseidon', location: 'olympus' }),
        hades: agent({ id: 'hades', location: 'thebes' }),
      },
      locations: {
        olympus,
        thebes: location({ id: 'thebes', connections: { olympus: 1 }, capacity: 1 }),
      },
    });
    const result = travelTool.precondition(state, 'poseidon', { to: 'thebes' });
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('capacity') });
  });

  it('fails to leave an isolated current location — travel out of tartarus fails', () => {
    const state = world({
      agents: { hades: agent({ id: 'hades', location: 'tartarus' }) },
      locations: { tartarus, thebes },
    });
    const result = travelTool.precondition(state, 'hades', { to: 'thebes' });
    expect(result).toEqual({ ok: false, reason: expect.stringContaining('isolated') });
  });

  it('`isolated` blocks outbound travel only: travel INTO tartarus succeeds', () => {
    // Directional semantics per the controller ruling: isolated == imprisonment (you cannot
    // leave), not a barrier to entry. Entry is governed purely by connections/capacity.
    const state = world({
      agents: { hades: agent({ id: 'hades', location: 'thebes' }) },
      locations: {
        tartarus,
        thebes: location({ id: 'thebes', connections: { olympus: 1, tartarus: 2 } }),
      },
    });
    const result = travelTool.precondition(state, 'hades', { to: 'tartarus' });
    expect(result).toEqual({ ok: true });

    const events = travelTool.resolve(state, 'hades', { to: 'tartarus' }, rng);
    expect(events).toEqual([
      expect.objectContaining({
        type: 'agent.moved',
        actor: 'hades',
        payload: { from: 'thebes', to: 'tartarus' },
      }),
    ]);
  });

  it('emits agent.moved on success, visible publicly', () => {
    const state = world({
      agents: { poseidon: agent({ id: 'poseidon', location: 'olympus' }) },
      locations: { olympus, thebes },
    });
    const events = travelTool.resolve(state, 'poseidon', { to: 'thebes' }, rng);
    expect(events).toEqual([
      expect.objectContaining({
        type: 'agent.moved',
        actor: 'poseidon',
        payload: { from: 'olympus', to: 'thebes' },
      }),
    ]);
    expect(travelTool.visibility(state, 'poseidon', { to: 'thebes' }, events)).toEqual({
      kind: 'public',
    });
  });
});

describe('smite', () => {
  it('costs a flat 10', () => {
    const state = world();
    expect(smiteTool.cost(state, 'zeus', { target: 'poseidon' })).toBe(10);
  });

  it('fails against a dead target', () => {
    const state = world({
      agents: { poseidon: agent({ id: 'poseidon', alive: false }) },
    });
    const result = smiteTool.precondition(state, 'zeus', { target: 'poseidon' });
    expect(result.ok).toBe(false);
  });

  it('deals 5-10 damage and does not require a shared location', () => {
    const state = world({
      agents: {
        zeus: agent({ id: 'zeus', location: 'olympus' }),
        poseidon: agent({ id: 'poseidon', location: 'thebes', power: 50 }),
      },
    });
    expect(smiteTool.precondition(state, 'zeus', { target: 'poseidon' })).toEqual({ ok: true });
    const events = smiteTool.resolve(state, 'zeus', { target: 'poseidon' }, rng);
    expect(events).toHaveLength(1);
    const payload = events[0]?.payload as { agent: string; delta: number; reason: string };
    expect(payload.agent).toBe('poseidon');
    expect(payload.reason).toBe('smitten');
    expect(payload.delta).toBeGreaterThanOrEqual(-10);
    expect(payload.delta).toBeLessThanOrEqual(-5);
  });

  it('emits agent.died when the hit drops the target to zero or below', () => {
    const state = world({
      agents: { poseidon: agent({ id: 'poseidon', location: 'thebes', power: 3 }) },
    });
    const events = smiteTool.resolve(state, 'zeus', { target: 'poseidon' }, rng);
    expect(events.map((e) => e.type)).toEqual(['power.changed', 'agent.died']);
    expect(events[1]?.target).toBe('poseidon');
  });

  it('does not emit agent.died when the target survives', () => {
    const state = world({
      agents: { poseidon: agent({ id: 'poseidon', location: 'thebes', power: 1000 }) },
    });
    const events = smiteTool.resolve(state, 'zeus', { target: 'poseidon' }, rng);
    expect(events.map((e) => e.type)).toEqual(['power.changed']);
  });
});

describe('bless', () => {
  it('costs 5 and emits worship.blessed, visible at the location', () => {
    const state = world({ locations: { thebes: location({ id: 'thebes' }) } });
    expect(blessTool.cost(state, 'zeus', { location: 'thebes' })).toBe(5);
    const events = blessTool.resolve(state, 'zeus', { location: 'thebes' }, rng);
    expect(events).toEqual([
      expect.objectContaining({ type: 'worship.blessed', payload: { location: 'thebes' } }),
    ]);
    expect(blessTool.visibility(state, 'zeus', { location: 'thebes' }, events)).toEqual({
      kind: 'location',
      location: 'thebes',
    });
  });
});

describe('swear-oath', () => {
  it('costs 2 and generates a stable id oath_<tick>_<actor>', () => {
    const state = world({ tick: 7 });
    expect(
      swearOathTool.cost(state, 'zeus', { to: 'poseidon', condition: 'peace', penalty: 10 }),
    ).toBe(2);
    const events = swearOathTool.resolve(
      state,
      'zeus',
      { to: 'poseidon', condition: 'peace', penalty: 10 },
      rng,
    );
    expect(events).toEqual([
      expect.objectContaining({
        type: 'oath.sworn',
        actor: 'zeus',
        target: 'oath_7_zeus',
        payload: { id: 'oath_7_zeus', sworn_to: 'poseidon', condition: 'peace', penalty: 10 },
      }),
    ]);
  });

  it('id generation is stable across repeated calls with the same state/actor', () => {
    const state = world({ tick: 7 });
    const a = swearOathTool.resolve(state, 'zeus', { to: null, condition: 'x', penalty: 1 }, rng);
    const b = swearOathTool.resolve(state, 'zeus', { to: null, condition: 'y', penalty: 2 }, rng);
    expect(a[0]?.target).toBe('oath_7_zeus');
    expect(b[0]?.target).toBe('oath_7_zeus');
  });

  it('is public', () => {
    const state = world();
    expect(
      swearOathTool.visibility(state, 'zeus', { to: null, condition: 'x', penalty: 1 }, []),
    ).toEqual({ kind: 'public' });
  });
});

describe('send-message', () => {
  it('costs 1 and emits a genuine private message.sent', () => {
    const state = world();
    expect(sendMessageTool.cost(state, 'zeus', { to: 'poseidon', body: 'hi' })).toBe(1);
    const events = sendMessageTool.resolve(state, 'zeus', { to: 'poseidon', body: 'hi' }, rng);
    expect(events).toEqual([
      expect.objectContaining({
        type: 'message.sent',
        actor: 'zeus',
        target: 'poseidon',
        payload: { from: 'zeus', to: 'poseidon', body: 'hi', provenance: 'genuine' },
      }),
    ]);
    expect(
      sendMessageTool.visibility(state, 'zeus', { to: 'poseidon', body: 'hi' }, events),
    ).toEqual({ kind: 'private', agents: ['poseidon'] });
  });
});
