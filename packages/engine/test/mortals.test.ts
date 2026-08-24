import { fileURLToPath } from 'node:url';
import type { AgentState, LocationState, SimEvent, WorldState } from '@theogony/core';
import { FateCardSchema, createRng } from '@theogony/core';
import { describe, expect, it } from 'vitest';
import { loadFateCards } from '../src/content/load.js';
import { applyFateCard } from '../src/mortals/fate.js';
import { stepMortals } from '../src/mortals/sim.js';

const FATE_CARDS_PATH = fileURLToPath(
  new URL('../../../scenarios/fate-cards.json', import.meta.url),
);

function agent(overrides: Partial<AgentState> & { id: string }): AgentState {
  return {
    name: overrides.id,
    domain: 'test',
    faction: 'test',
    location: 'thebes',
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

function world(overrides: {
  agents?: Record<string, AgentState>;
  locations?: Record<string, LocationState>;
}): WorldState {
  return {
    tick: 0,
    agents: overrides.agents ?? {},
    locations: overrides.locations ?? {},
    oaths: [],
    activeTriggers: [],
  };
}

/** Minimal `SimEvent` for feeding into `stepMortals` as `tickEvents`; only the fields
 * `stepMortals`/`applyFateCard` actually read are meaningful here. */
function ev(overrides: Partial<SimEvent> & { type: string }): SimEvent {
  return {
    runId: 'r',
    branchId: 'b',
    tick: 0,
    seq: 0,
    actor: null,
    target: null,
    location: null,
    visibility: { kind: 'hidden' },
    payload: {},
    intervention: false,
    ...overrides,
  };
}

const rng = createRng('mortals-test');

describe('stepMortals', () => {
  it('drifts worship toward the only acting god, normalizing to 1 over repeated ticks', () => {
    let state = world({
      agents: { zeus: agent({ id: 'zeus', location: 'thebes' }) },
      locations: { thebes: location({ id: 'thebes', population: 1000 }) },
    });
    const presence = [ev({ type: 'agent.selected', payload: { agents: ['zeus'] } })];

    // With a single acting god, `normalize` puts the drifted share at exactly 1 from the very
    // first tick (dividing a single positive weight by itself is always 1, regardless of the
    // raw pre-normalize value) — so this hits steady state immediately, and (Important 8) every
    // tick after the first is a genuine no-op: `mortal.worship` is emitted once, then withheld.
    const firstTick = stepMortals(state, presence, rng.fork('tick-0'));
    const firstWorshipEvent = firstTick.find((e) => e.type === 'mortal.worship');
    expect(firstWorshipEvent).toBeDefined();
    const firstWorship = (firstWorshipEvent?.payload as { worship: Record<string, number> })
      .worship;
    const thebes = state.locations.thebes;
    if (!thebes) throw new Error('missing thebes');
    state = {
      ...state,
      locations: { ...state.locations, thebes: { ...thebes, worship: firstWorship } },
    };

    for (let i = 1; i < 10; i++) {
      const events = stepMortals(state, presence, rng.fork(`tick-${i}`));
      expect(events.some((e) => e.type === 'mortal.worship')).toBe(false);
    }

    const finalShare = state.locations.thebes?.worship.zeus ?? 0;
    expect(finalShare).toBeCloseTo(1, 10);
    const shareSum = Object.values(state.locations.thebes?.worship ?? {}).reduce(
      (s, v) => s + v,
      0,
    );
    expect(shareSum).toBeCloseTo(1, 10);
  });

  it('Important 8: does not re-emit mortal.worship when the drifted share is unchanged from ' +
    'the prior share (steady state), but still emits when it genuinely differs', () => {
    const steadyState = world({
      agents: { zeus: agent({ id: 'zeus', location: 'thebes' }) },
      locations: {
        thebes: location({ id: 'thebes', population: 1000, worship: { zeus: 1 } }),
      },
    });
    const presence = [ev({ type: 'agent.selected', payload: { agents: ['zeus'] } })];
    const noOpEvents = stepMortals(steadyState, presence, rng.fork('steady'));
    expect(noOpEvents.some((e) => e.type === 'mortal.worship')).toBe(false);

    // A second god now enters the picture: the drifted share genuinely moves off {zeus: 1}.
    const contested = world({
      agents: {
        zeus: agent({ id: 'zeus', location: 'thebes' }),
        hera: agent({ id: 'hera', location: 'thebes' }),
      },
      locations: {
        thebes: location({ id: 'thebes', population: 1000, worship: { zeus: 1 } }),
      },
    });
    const contestedEvents = stepMortals(contested, presence, rng.fork('contested'));
    expect(contestedEvents.some((e) => e.type === 'mortal.worship')).toBe(true);
  });

  it("a blessing doubles the blessing god's attention weight against a second, merely-present god", () => {
    const state = world({
      agents: {
        zeus: agent({ id: 'zeus', location: 'thebes' }),
        hera: agent({ id: 'hera', location: 'thebes' }),
      },
      locations: { thebes: location({ id: 'thebes', population: 1000 }) },
    });
    const tickEvents = [
      ev({
        type: 'worship.blessed',
        actor: 'zeus',
        location: 'thebes',
        payload: { location: 'thebes' },
      }),
    ];

    const events = stepMortals(state, tickEvents, rng);
    const worship = events.find((e) => e.type === 'mortal.worship');
    const share = (worship?.payload as { worship: Record<string, number> }).worship;

    // zeus (present + blessed => weight 2) vs hera (present only => weight 1): 2/3 vs 1/3.
    expect(share.zeus).toBeCloseTo(2 / 3, 10);
    expect(share.hera).toBeCloseTo(1 / 3, 10);
  });

  it('grows population by 1% per tick, scaled by the location fertility property', () => {
    const state = world({
      locations: {
        thebes: location({ id: 'thebes', population: 1000, properties: { fertility: 2 } }),
      },
    });
    const events = stepMortals(state, [], rng);
    const popEvent = events.find((e) => e.type === 'mortal.population');
    expect(popEvent).toMatchObject({
      type: 'mortal.population',
      actor: null,
      visibility: { kind: 'public' },
      payload: { location: 'thebes', delta: 20 }, // 1000 * 0.01 * fertility(2)
    });
  });

  it('emits no population/worship events for a location with 0 population', () => {
    const state = world({
      locations: { olympus: location({ id: 'olympus', population: 0 }) },
    });
    const events = stepMortals(state, [], rng);
    expect(events).toEqual([]);
  });

  it('normalize handles the zero-sum edge (empty region, no gods) without NaN', () => {
    const state = world({
      locations: { thebes: location({ id: 'thebes', population: 1000 }) },
    });
    const events = stepMortals(state, [], rng);
    const worship = events.find((e) => e.type === 'mortal.worship');
    expect(worship).toBeUndefined();
    for (const e of events) {
      for (const v of Object.values(e.payload)) {
        expect(Number.isNaN(v)).toBe(false);
      }
    }
  });

  it('worship-to-power formula is exact on a hand-computed case', () => {
    // Steady state: zeus already holds 100% share at thebes, and stays the only acting god, so
    // the drifted share stays exactly 1.0. Population starts at 500 (no fertility property, so
    // baseline 1% growth -> +5, newPopulation = 505). floor(1.0 * 505 / 500) = 1.
    const state = world({
      agents: { zeus: agent({ id: 'zeus', location: 'thebes' }) },
      locations: {
        thebes: location({ id: 'thebes', population: 500, worship: { zeus: 1 } }),
      },
    });
    const events = stepMortals(state, [], rng);
    const powerEvent = events.find((e) => e.type === 'power.changed');
    expect(powerEvent).toMatchObject({
      type: 'power.changed',
      actor: null,
      target: 'zeus',
      visibility: { kind: 'public' },
      payload: { agent: 'zeus', delta: 1, reason: 'worship' },
      intervention: false,
    });
  });

  it('is deterministic: the same seed produces the same drift across independent calls', () => {
    const state = world({
      agents: {
        zeus: agent({ id: 'zeus', location: 'thebes' }),
        hera: agent({ id: 'hera', location: 'thebes' }),
      },
      locations: {
        thebes: location({ id: 'thebes', population: 1000, worship: { zeus: 0.6, hera: 0.4 } }),
      },
    });
    const a = stepMortals(state, [], createRng('same-seed'));
    const b = stepMortals(state, [], createRng('same-seed'));
    expect(a).toEqual(b);
  });
});

describe('applyFateCard', () => {
  const famine = {
    id: 'famine',
    name: 'Famine',
    description: 'test',
    affectedLocations: ['thebes'],
    deltas: { populationPct: -0.5 },
  };

  it('halves population in affected regions and emits fate.struck', () => {
    const state = world({
      locations: { thebes: location({ id: 'thebes', population: 1000 }) },
    });
    const events = applyFateCard(famine, state, false);

    expect(events[0]).toMatchObject({
      type: 'fate.struck',
      actor: null,
      visibility: { kind: 'public' },
      payload: { card: 'famine', name: 'Famine' },
      intervention: false,
    });
    const popEvent = events.find((e) => e.type === 'mortal.population');
    expect(popEvent).toMatchObject({
      payload: { location: 'thebes', delta: -500 },
    });
  });

  it('sets intervention from the explicit param, not internally', () => {
    const state = world({ locations: { thebes: location({ id: 'thebes', population: 1000 }) } });
    const operatorInvoked = applyFateCard(famine, state, true);
    const triggerInvoked = applyFateCard(famine, state, false);
    expect(operatorInvoked.every((e) => e.intervention)).toBe(true);
    expect(triggerInvoked.every((e) => e.intervention)).toBe(false);
  });

  it('leaves unaffected locations untouched', () => {
    const state = world({
      locations: {
        thebes: location({ id: 'thebes', population: 1000 }),
        olympus: location({ id: 'olympus', population: 0 }),
      },
    });
    const events = applyFateCard(famine, state, false);
    expect(events.some((e) => e.location === 'olympus')).toBe(false);
  });
});

describe('scenarios/fate-cards.json', () => {
  it('validates against FateCardSchema and includes the Spec §B3.7 set', () => {
    const cards = loadFateCards(FATE_CARDS_PATH);
    for (const card of cards) {
      expect(() => FateCardSchema.parse(card)).not.toThrow();
    }
    const ids = cards.map((c) => c.id).sort();
    expect(ids).toEqual(['famine', 'hero-born', 'plague', 'war']);
  });
});
