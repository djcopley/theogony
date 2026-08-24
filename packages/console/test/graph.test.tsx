import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Scenario, SimEvent } from '@theogony/core';
import { afterEach, describe, expect, it } from 'vitest';
import { resetProjectionCache } from '../src/data/projections';
import { useStore } from '../src/data/store';
import {
  GraphView,
  NO_FLIP_TEXT,
  computeGraphEdges,
  edgeKindFor,
  edgeStrengthFor,
  polarPositions,
} from '../src/views/graph';

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  cb: ResizeObserverCallback;
  el: Element | null = null;
  constructor(cb: ResizeObserverCallback) {
    this.cb = cb;
    FakeResizeObserver.instances.push(this);
  }
  observe(el: Element) {
    this.el = el;
    this.cb(
      [{ contentRect: { width: 400, height: 300 } } as ResizeObserverEntry],
      this as unknown as ResizeObserver,
    );
  }
  unobserve() {}
  disconnect() {}
}

// biome-ignore lint/suspicious/noExplicitAny: jsdom has no ResizeObserver; test-only polyfill.
(globalThis as any).ResizeObserver = FakeResizeObserver;

afterEach(() => {
  cleanup();
  useStore.getState().reset();
  resetProjectionCache();
});

function scenario(overrides: Partial<Scenario> = {}): Scenario {
  return {
    id: 'graph-test',
    name: 'Graph Test',
    seed: 'seed-1',
    agents: [
      {
        name: 'Zeus',
        domain: 'sky',
        faction: 'olympus',
        prompt: 'p',
        tools: [],
        modelTier: 'standard',
        icon: 'lightning-trio',
        startingPower: 10,
        startingTrust: {},
        startingLocation: 'olympus',
      },
      {
        name: 'Poseidon',
        domain: 'sea',
        faction: 'sea',
        prompt: 'p',
        tools: [],
        modelTier: 'standard',
        icon: 'trident-shield',
        startingPower: 10,
        startingTrust: {},
        startingLocation: 'olympus',
      },
      {
        name: 'Hades',
        domain: 'underworld',
        faction: 'underworld',
        prompt: 'p',
        tools: [],
        modelTier: 'standard',
        icon: 'crowned-skull',
        startingPower: 10,
        startingTrust: {},
        startingLocation: 'tartarus',
      },
    ],
    locations: {
      olympus: {
        name: 'Olympus',
        connections: { tartarus: 1 },
        capacity: null,
        properties: {},
        population: 0,
      },
      tartarus: {
        name: 'Tartarus',
        connections: { olympus: 1 },
        capacity: null,
        properties: {},
        population: 0,
      },
    },
    trust: { poseidon: { zeus: 0.6 }, zeus: { poseidon: 0.6 } },
    propheciesInFlight: [],
    maxConcurrentAgents: 8,
    tokenCeiling: null,
    agentsPerTick: 3,
    reflectEveryNTicks: 5,
    ...overrides,
  };
}

function ev(overrides: Partial<SimEvent>): SimEvent {
  return {
    runId: 'graph-test',
    branchId: 'branch-a',
    tick: 0,
    seq: 0,
    type: 'tick.phase',
    actor: null,
    target: null,
    location: null,
    payload: {},
    visibility: { kind: 'hidden' },
    intervention: false,
    ...overrides,
  } as SimEvent;
}

describe('edgeKindFor', () => {
  it('maps trust > 0.15 to trust', () => {
    expect(edgeKindFor(0.16, 0)).toBe('trust');
    expect(edgeKindFor(0.15, 0)).not.toBe('trust');
  });

  it('maps trust <= -0.15 to enmity', () => {
    expect(edgeKindFor(-0.15, 0)).toBe('enmity');
    expect(edgeKindFor(-0.14, 0)).not.toBe('enmity');
  });

  it('maps |debt| >= 1 to debt when trust is near-zero', () => {
    expect(edgeKindFor(0, 1)).toBe('debt');
    expect(edgeKindFor(0.1, -1)).toBe('debt');
    expect(edgeKindFor(0, 0.9)).toBeNull();
  });

  it('skips near-zero relationships entirely', () => {
    expect(edgeKindFor(0, 0)).toBeNull();
    expect(edgeKindFor(0.1, 0.5)).toBeNull();
  });
});

describe('edgeStrengthFor', () => {
  it('clamps trust/enmity strength to |value| in 0..1', () => {
    expect(edgeStrengthFor('trust', 0.9, 0)).toBeCloseTo(0.9);
    expect(edgeStrengthFor('enmity', -1.4, 0)).toBe(1);
  });

  it('scales debt strength by debt/5, clamped to 1', () => {
    expect(edgeStrengthFor('debt', 0, 2.5)).toBeCloseTo(0.5);
    expect(edgeStrengthFor('debt', 0, 12)).toBe(1);
  });
});

describe('polarPositions', () => {
  it('places tokens on a circle with r = max(60, min(W,H)*0.38)', () => {
    const positions = polarPositions(['zeus', 'poseidon', 'hades'], 1000, 1000);
    const zeus = positions.zeus as { x: number; y: number };
    const dist = Math.hypot(zeus.x - 500, zeus.y - 500);
    expect(dist).toBeCloseTo(380, 0);
  });

  it('floors the radius at 60 on a tiny plate', () => {
    const positions = polarPositions(['zeus', 'poseidon'], 50, 50);
    const zeus = positions.zeus as { x: number; y: number };
    const dist = Math.hypot(zeus.x - 25, zeus.y - 25);
    expect(dist).toBeCloseTo(60, 0);
  });
});

describe('computeGraphEdges', () => {
  const agentIds = ['zeus', 'poseidon', 'hades'];

  it('reports the verbatim no-flip sentence when nothing changed', () => {
    const s = scenario();
    const { flipNote } = computeGraphEdges(s, [], 'branch-a', 10, agentIds);
    expect(flipNote).toBe(NO_FLIP_TEXT);
  });

  it('renders a trust edge seeded from scenario.trust with no events', () => {
    const s = scenario();
    const { edges } = computeGraphEdges(s, [], 'branch-a', 10, agentIds);
    const edge = edges.find((e) => e.from === 'zeus' && e.to === 'poseidon');
    expect(edge).toMatchObject({ kind: 'trust', value: 0.6 });
  });

  it('detects a flip within the last 6 ticks and names the exact flip tick', () => {
    const s = scenario({ trust: { zeus: { poseidon: 0.6 }, poseidon: { zeus: 0.2 } } });
    // At tick 8, zeus smites poseidon: poseidon's trust in zeus drops -0.4 -> enmity.
    const events: SimEvent[] = [
      ev({
        tick: 8,
        seq: 0,
        type: 'power.changed',
        actor: 'zeus',
        target: 'poseidon',
        payload: { agent: 'poseidon', delta: -5, reason: 'smitten' },
      }),
    ];
    const { edges, flipNote } = computeGraphEdges(s, events, 'branch-a', 10, agentIds);
    const edge = edges.find((e) => e.from === 'poseidon' && e.to === 'zeus');
    expect(edge?.kind).toBe('enmity');
    expect(edge?.flipped).toBe(true);
    expect(flipNote).toBe('Poseidon → Zeus flipped trust 0.20 → enmity -0.20 at t8.');
  });

  it('does not flag a flip when the change happened outside the 6-tick window', () => {
    const s = scenario({ trust: { zeus: { poseidon: 0.6 }, poseidon: { zeus: 0.2 } } });
    const events: SimEvent[] = [
      ev({
        tick: 1,
        seq: 0,
        type: 'power.changed',
        actor: 'zeus',
        target: 'poseidon',
        payload: { agent: 'poseidon', delta: -5, reason: 'smitten' },
      }),
    ];
    // graphTick 20: window starts at 14, well after the tick-1 smite.
    const { edges, flipNote } = computeGraphEdges(s, events, 'branch-a', 20, agentIds);
    const edge = edges.find((e) => e.from === 'poseidon' && e.to === 'zeus');
    expect(edge?.kind).toBe('enmity');
    expect(edge?.flipped).toBe(false);
    expect(flipNote).toBe(NO_FLIP_TEXT);
  });

  it('highlights and notes a brand-new edge (no edge 6 ticks ago) with the "turned to" form', () => {
    // No seed trust at all between poseidon and zeus: the pair starts with no edge.
    const s = scenario({ trust: {} });
    // At tick 8, zeus sends poseidon a favor: poseidon now owes zeus +1 debt (>= the debt
    // threshold), so the poseidon -> zeus edge appears out of nothing.
    const events: SimEvent[] = [
      ev({
        tick: 8,
        seq: 0,
        type: 'message.sent',
        actor: 'zeus',
        payload: { from: 'zeus', to: 'poseidon', favor: true },
      }),
    ];
    const { edges, flipNote } = computeGraphEdges(s, events, 'branch-a', 10, agentIds);
    const edge = edges.find((e) => e.from === 'poseidon' && e.to === 'zeus');
    expect(edge?.kind).toBe('debt');
    expect(edge?.flipped).toBe(true);
    expect(flipNote).toBe('Poseidon → Zeus turned to debt at t8.');
  });

  it('does not treat a still-absent edge (near-zero at both ticks) as a flip', () => {
    const s = scenario({ trust: {} });
    const { edges, flipNote } = computeGraphEdges(s, [], 'branch-a', 10, agentIds);
    expect(edges.find((e) => e.from === 'poseidon' && e.to === 'zeus')).toBeUndefined();
    expect(flipNote).toBe(NO_FLIP_TEXT);
  });
});

describe('GraphView (rendered)', () => {
  it('renders legend, plate tokens, flip note and a working morph-to-tick slider', () => {
    const s = scenario({ trust: { zeus: { poseidon: 0.6 }, poseidon: { zeus: 0.2 } } });
    const events: SimEvent[] = [
      ev({
        tick: 8,
        seq: 0,
        type: 'power.changed',
        actor: 'zeus',
        target: 'poseidon',
        payload: { agent: 'poseidon', delta: -5, reason: 'smitten' },
      }),
    ];
    useStore.getState().adoptRun({
      runId: 'graph-test',
      branch: 'branch-a',
      scenario: s,
      status: {
        tick: 10,
        phase: 'narrated',
        runStatus: 'active',
        agents: [],
        tokens: { perTick: 0, total: 0 },
      },
      events,
      branches: [],
    });

    render(<GraphView />);

    expect(screen.getByText('relationship graph')).toBeInTheDocument();
    expect(screen.getByText('trust')).toBeInTheDocument();
    expect(screen.getByText('debt')).toBeInTheDocument();
    expect(screen.getByText('enmity')).toBeInTheDocument();
    expect(screen.getByText(/flipped trust 0.20 → enmity -0.20 at t8\./)).toBeInTheDocument();
    expect(screen.getAllByText('Zeus').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Poseidon').length).toBeGreaterThan(0);

    const slider = screen.getByLabelText('morph to tick') as HTMLInputElement;
    expect(slider.value).toBe('10');
    fireEvent.change(slider, { target: { value: '2' } });
    expect(screen.getByText('t2')).toBeInTheDocument();
    // At t2 (before the t8 smite), no flip has happened yet within its own 6-tick window.
    expect(screen.getByText(NO_FLIP_TEXT)).toBeInTheDocument();
  });
});
