import { describe, expect, it } from 'vitest';
import type { SimEvent, WorldState } from '../src/index.js';
import { falseBeliefCount, projectBeliefs } from '../src/index.js';

function ev(partial: Partial<SimEvent> & Pick<SimEvent, 'type'>): SimEvent {
  return {
    runId: 'run',
    branchId: 'branch',
    tick: 0,
    seq: 0,
    actor: null,
    target: null,
    location: null,
    visibility: { kind: 'public' },
    payload: {},
    intervention: false,
    ...partial,
  };
}

function truth(overrides: Partial<WorldState> = {}): WorldState {
  return {
    tick: 0,
    agents: {},
    locations: {},
    oaths: [],
    activeTriggers: [],
    ...overrides,
  };
}

describe('projectBeliefs', () => {
  it('seeds a witnessed belief for agents who can see a public agent.moved event', () => {
    const events: SimEvent[] = [
      ev({
        type: 'agent.moved',
        actor: 'zeus',
        tick: 0,
        seq: 0,
        visibility: { kind: 'public' },
        payload: { from: 'olympus', to: 'thebes' },
      }),
    ];
    const beliefs = projectBeliefs(events);
    const zeusBelief = beliefs.zeus?.find((b) => b.subject === 'zeus');
    // zeus's own move is visible to zeus too (actor is always a witness).
    expect(zeusBelief).toMatchObject({
      claim: 'location-of:zeus=thebes',
      source: 'witnessed',
      confidence: 1,
      truthful: true,
    });
  });

  it('seeds beliefs only for agents who can actually witness a location-scoped event', () => {
    const events: SimEvent[] = [
      // Poseidon establishes he is at thebes.
      ev({
        type: 'agent.moved',
        actor: 'poseidon',
        tick: 0,
        seq: 0,
        visibility: { kind: 'public' },
        payload: { from: 'olympus', to: 'thebes' },
      }),
      // A location-scoped event at thebes: only agents physically at thebes at that tick see it.
      ev({
        type: 'power.changed',
        actor: null,
        tick: 1,
        seq: 0,
        visibility: { kind: 'location', location: 'thebes' },
        payload: { agent: 'poseidon', delta: -5, reason: 'test' },
      }),
    ];
    const beliefs = projectBeliefs(events);
    expect(
      beliefs.poseidon?.some((b) => b.subject === 'poseidon' && b.claim.startsWith('power-of')),
    ).toBe(true);
    // hades never moved anywhere, so has no known location and cannot witness a location event.
    expect(
      (beliefs.hades ?? []).some((b) => b.subject === 'poseidon' && b.claim.startsWith('power-of')),
    ).toBe(false);
  });

  it('belief.set overrides an earlier belief with the same (subject, claim-kind) for that holder', () => {
    const events: SimEvent[] = [
      ev({
        type: 'agent.moved',
        actor: 'poseidon',
        tick: 0,
        seq: 0,
        visibility: { kind: 'public' },
        payload: { from: 'olympus', to: 'thebes' },
      }),
      ev({
        type: 'belief.set',
        actor: null,
        tick: 2,
        seq: 0,
        visibility: { kind: 'hidden' },
        payload: {
          subject: 'poseidon',
          claim: 'location-of:poseidon=tartarus',
          confidence: 0.9,
          source: 'rumor',
          holder: 'poseidon',
          truthful: false,
        },
      }),
    ];
    const beliefs = projectBeliefs(events);
    const poseidonBeliefs = (beliefs.poseidon ?? []).filter(
      (b) => b.subject === 'poseidon' && b.claim.startsWith('location-of'),
    );
    expect(poseidonBeliefs).toHaveLength(1);
    expect(poseidonBeliefs[0]).toMatchObject({
      claim: 'location-of:poseidon=tartarus',
      source: 'rumor',
      truthful: false,
    });
  });
});

describe('falseBeliefCount', () => {
  it('counts an explicitly planted truthful:false belief', () => {
    const beliefs = {
      hades: [
        {
          subject: 'zeus',
          claim: 'Zeus fears the sea.',
          confidence: 0.5,
          source: 'rumor',
          tickLearned: 0,
          truthful: false,
        },
      ],
    };
    expect(falseBeliefCount('hades', beliefs, truth())).toBe(1);
  });

  it('counts a stale location-of claim that contradicts ground truth after the subject moved', () => {
    const beliefs = {
      hades: [
        {
          subject: 'poseidon',
          claim: 'location-of:poseidon=olympus',
          confidence: 1,
          source: 'witnessed',
          tickLearned: 0,
          truthful: true,
        },
      ],
    };
    const groundTruth = truth({
      agents: {
        poseidon: {
          id: 'poseidon',
          name: 'Poseidon',
          domain: 'sea',
          faction: 'olympians',
          location: 'thebes',
          power: 90,
          alive: true,
          modelTier: 'default',
          tools: [],
        },
      },
    });
    expect(falseBeliefCount('hades', beliefs, groundTruth)).toBe(1);
  });

  it('never counts free-text claims as false unless explicitly marked truthful:false', () => {
    const beliefs = {
      hades: [
        {
          subject: 'zeus',
          claim: 'Zeus seemed angry today.',
          confidence: 0.3,
          source: 'inference',
          tickLearned: 0,
          truthful: null,
        },
      ],
    };
    expect(falseBeliefCount('hades', beliefs, truth())).toBe(0);
  });
});
