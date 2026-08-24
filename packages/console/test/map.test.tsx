import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { Scenario, SimEvent, WorldState } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Projections } from '../src/data/projections';
import { useStore } from '../src/data/store';
import { MapView } from '../src/views/map';
import { locationFaction } from '../src/views/map/derive';
import type { Intent } from '../src/views/map/intent-arrows';
import { IntentArrows, deriveIntents } from '../src/views/map/intent-arrows';
import { densityBlobRadius } from '../src/views/map/mortal-density';
import type { PlateProps } from '../src/views/map/plate';
import { Plate, TravelingToken, locationPositions, travelDurationMs } from '../src/views/map/plate';

vi.mock('../src/data/projections', () => ({
  computeProjections: vi.fn(),
}));

import { computeProjections } from '../src/data/projections';

const RUN_ID = 'run_41';
const BRANCH = 'run_41-root';
const TICK = 420;

function agent(overrides: Partial<WorldState['agents'][string]>): WorldState['agents'][string] {
  return {
    id: 'zeus',
    name: 'Zeus',
    domain: 'sky',
    faction: 'olympus',
    location: 'olympus',
    power: 5,
    alive: true,
    modelTier: 'opus-4.6',
    tools: [],
    ...overrides,
  };
}

function makeWorld(agents: WorldState['agents']): WorldState {
  return {
    tick: TICK,
    agents,
    locations: {
      olympus: {
        id: 'olympus',
        name: 'Olympus',
        connections: { thebes: 2 },
        capacity: null,
        properties: {},
        population: 0,
        worship: {},
      },
      thebes: {
        id: 'thebes',
        name: 'Thebes',
        connections: { olympus: 2 },
        capacity: null,
        properties: {},
        population: 1000,
        worship: { zeus: 0.5 },
      },
    },
    oaths: [],
    activeTriggers: [],
  };
}

function makeEvent(overrides: Partial<SimEvent> & { tick: number; seq: number }): SimEvent {
  return {
    runId: RUN_ID,
    branchId: BRANCH,
    type: 'test.event',
    actor: null,
    target: null,
    location: null,
    visibility: { kind: 'public' },
    payload: {},
    intervention: false,
    ...overrides,
  };
}

function makeProjections(world: WorldState): Projections {
  return {
    world,
    beliefs: {},
    trust: {},
    worship: { byRegion: {}, total: {} },
    divergence: { perAgent: {}, total: 0 },
  };
}

const SCENARIO = {
  id: 'triad',
  locations: {
    olympus: {
      name: 'Olympus',
      connections: { thebes: 2 },
      capacity: null,
      properties: {},
      population: 0,
      x: 50,
      y: 18,
    },
    thebes: {
      name: 'Thebes',
      connections: { olympus: 2 },
      capacity: null,
      properties: {},
      population: 1000,
      x: 30,
      y: 70,
    },
  },
  // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for map tests
} as any as Scenario;

afterEach(() => {
  cleanup();
  useStore.getState().reset();
  vi.mocked(computeProjections).mockReset();
});

beforeEach(() => {
  useStore.setState({
    scenario: SCENARIO,
    branch: BRANCH,
    tick: TICK,
    liveTick: TICK,
    events: [],
  });
});

describe('pure geometry/formula helpers', () => {
  it('densityBlobRadius: 60 + (pop/41200)*90', () => {
    expect(densityBlobRadius(0)).toBeCloseTo(60);
    expect(densityBlobRadius(41200)).toBeCloseTo(150);
    expect(densityBlobRadius(20600)).toBeCloseTo(105);
  });

  it('travelDurationMs: cost x 320ms, capped at 1200ms', () => {
    expect(travelDurationMs(1)).toBe(320);
    expect(travelDurationMs(2)).toBe(640);
    expect(travelDurationMs(10)).toBe(1200);
  });

  it('travelDurationMs: collapses to 0 under data-motion=instant', () => {
    expect(travelDurationMs(3, 'instant')).toBe(0);
  });

  it('locationPositions: uses scenario x/y when present', () => {
    const pos = locationPositions({ olympus: { x: 50, y: 18 } });
    expect(pos.olympus).toEqual({ x: 50, y: 18 });
  });

  it('locationPositions: distributes unpositioned locations on a circle', () => {
    const pos = locationPositions({ a: {}, b: {} });
    expect(pos.a).toBeDefined();
    expect(pos.b).toBeDefined();
    expect(pos.a).not.toEqual(pos.b);
  });
});

describe('locationFaction precedence (shared by plate + side panel)', () => {
  it('top-worship god wins whenever the location has worship data', () => {
    const world = makeWorld({
      zeus: agent({ id: 'zeus', faction: 'olympus', location: 'thebes', power: 1 }),
      poseidon: agent({ id: 'poseidon', faction: 'sea', location: 'thebes', power: 10 }),
    });
    // thebes.worship = { zeus: 0.5 } from makeWorld — zeus's faction wins even though poseidon
    // is the higher-power occupant.
    expect(locationFaction('thebes', world)).toBe('olympus');
  });

  it('falls back to the highest-power living occupant when there is no worship data', () => {
    const world = makeWorld({
      zeus: agent({ id: 'zeus', faction: 'olympus', location: 'olympus', power: 3 }),
      poseidon: agent({ id: 'poseidon', faction: 'sea', location: 'olympus', power: 10 }),
    });
    // olympus.worship = {} from makeWorld — no worship data, so the higher-power occupant
    // (poseidon) decides the hue, not zeus.
    expect(locationFaction('olympus', world)).toBe('sea');
  });

  it('falls back to none with no worship data and no living occupants', () => {
    const world = makeWorld({});
    expect(locationFaction('olympus', world)).toBe('none');
  });

  it('ignores dead occupants in the occupant fallback', () => {
    const world = makeWorld({
      zeus: agent({ id: 'zeus', faction: 'olympus', location: 'olympus', power: 10, alive: false }),
    });
    expect(locationFaction('olympus', world)).toBe('none');
  });
});

describe('deriveIntents', () => {
  const world = makeWorld({
    zeus: agent({ location: 'thebes' }),
    hera: agent({ id: 'hera', name: 'Hera', location: 'thebes' }),
  });
  const prevWorld = makeWorld({
    zeus: agent({ location: 'olympus' }),
    hera: agent({ id: 'hera', name: 'Hera', location: 'thebes' }),
  });

  it('reads a travel intent from args.to', () => {
    const events = [
      makeEvent({
        tick: TICK,
        seq: 0,
        type: 'action.declared',
        actor: 'zeus',
        payload: { tool: 'travel', args: { to: 'thebes' }, priority: 0 },
      }),
    ];
    const [intent] = deriveIntents(events, TICK, world, prevWorld);
    expect(intent?.fromLoc).toBe('olympus');
    expect(intent?.toLoc).toBe('thebes');
    expect(intent?.outcome).toBe('pending');
  });

  it('reads a targeted-tool intent from args.target (an agent)', () => {
    const events = [
      makeEvent({
        tick: TICK,
        seq: 0,
        type: 'action.declared',
        actor: 'zeus',
        payload: { tool: 'bless', args: { target: 'hera' }, priority: 0 },
      }),
    ];
    const localPrev = makeWorld({
      zeus: agent({ location: 'olympus' }),
      hera: agent({ id: 'hera', name: 'Hera', location: 'thebes' }),
    });
    const [intent] = deriveIntents(events, TICK, world, localPrev);
    expect(intent?.fromLoc).toBe('olympus');
    expect(intent?.toLoc).toBe('thebes');
    expect(intent?.targetLabel).toBe('hera');
  });

  it('reads a bless intent from args.location', () => {
    const events = [
      makeEvent({
        tick: TICK,
        seq: 0,
        type: 'action.declared',
        actor: 'zeus',
        payload: { tool: 'bless', args: { location: 'thebes' }, priority: 0 },
      }),
    ];
    const [intent] = deriveIntents(events, TICK, world, prevWorld);
    expect(intent?.fromLoc).toBe('olympus');
    expect(intent?.toLoc).toBe('thebes');
    expect(intent?.targetLabel).toBe('thebes');
  });

  it('reads a send-message intent from args.to naming an agent, not a location', () => {
    const events = [
      makeEvent({
        tick: TICK,
        seq: 0,
        type: 'action.declared',
        actor: 'zeus',
        payload: { tool: 'send-message', args: { to: 'hera', body: 'meet me' }, priority: 0 },
      }),
    ];
    const [intent] = deriveIntents(events, TICK, world, prevWorld);
    expect(intent?.fromLoc).toBe('olympus');
    expect(intent?.toLoc).toBe('thebes');
    expect(intent?.targetLabel).toBe('hera');
  });

  it('reads a swear-oath intent from args.to naming an agent', () => {
    const events = [
      makeEvent({
        tick: TICK,
        seq: 0,
        type: 'action.declared',
        actor: 'zeus',
        payload: {
          tool: 'swear-oath',
          args: { to: 'hera', condition: 'peace', penalty: 5 },
          priority: 0,
        },
      }),
    ];
    const [intent] = deriveIntents(events, TICK, world, prevWorld);
    expect(intent?.toLoc).toBe('thebes');
    expect(intent?.targetLabel).toBe('hera');
  });

  it('reads a null-target swear-oath as self/local', () => {
    const events = [
      makeEvent({
        tick: TICK,
        seq: 0,
        type: 'action.declared',
        actor: 'zeus',
        payload: {
          tool: 'swear-oath',
          args: { to: null, condition: 'peace', penalty: 5 },
          priority: 0,
        },
      }),
    ];
    const [intent] = deriveIntents(events, TICK, world, prevWorld);
    expect(intent?.toLoc).toBeNull();
  });

  it('does not read a destination out of free-text args', () => {
    const events = [
      makeEvent({
        tick: TICK,
        seq: 0,
        type: 'action.declared',
        actor: 'zeus',
        payload: { tool: 'speak', args: { message: 'thebes' }, priority: 0 },
      }),
    ];
    const [intent] = deriveIntents(events, TICK, world, prevWorld);
    expect(intent?.toLoc).toBeNull();
  });

  it('reads a self/local intent as toLoc: null', () => {
    const events = [
      makeEvent({
        tick: TICK,
        seq: 0,
        type: 'action.declared',
        actor: 'zeus',
        payload: { tool: 'speak', args: {}, priority: 0 },
      }),
    ];
    const [intent] = deriveIntents(events, TICK, world, prevWorld);
    expect(intent?.toLoc).toBeNull();
  });

  it('resolves outcome ok/failed from a matching action.resolved event', () => {
    const declared = makeEvent({
      tick: TICK,
      seq: 0,
      type: 'action.declared',
      actor: 'zeus',
      payload: { tool: 'travel', args: { to: 'thebes' }, priority: 0 },
    });
    const resolvedOk = makeEvent({
      tick: TICK,
      seq: 1,
      type: 'action.resolved',
      actor: 'zeus',
      payload: { tool: 'travel', declaredSeq: 0, outcome: 'ok' },
    });
    const [intent] = deriveIntents([declared, resolvedOk], TICK, world, prevWorld);
    expect(intent?.outcome).toBe('ok');

    const resolvedFailed = { ...resolvedOk, payload: { ...resolvedOk.payload, outcome: 'failed' } };
    const [failedIntent] = deriveIntents([declared, resolvedFailed], TICK, world, prevWorld);
    expect(failedIntent?.outcome).toBe('failed');
  });
});

describe('IntentArrows', () => {
  const positions = { olympus: { x: 50, y: 18 }, thebes: { x: 30, y: 70 } };

  function intent(overrides: Partial<Intent>): Intent {
    return {
      id: 'ev_420_0',
      actor: 'zeus',
      tool: 'travel',
      args: {},
      fromLoc: 'olympus',
      toLoc: 'thebes',
      targetLabel: 'thebes',
      tick: TICK,
      seq: 0,
      outcome: 'pending',
      intervention: false,
      ...overrides,
    };
  }

  it('declared (pending) arrow is dashed amber', () => {
    const { container } = render(
      <IntentArrows intents={[intent({ outcome: 'pending' })]} positions={positions} />,
    );
    const path = container.querySelector('[data-testid="intent-arrow-ev_420_0"]');
    expect(path).not.toBeNull();
    expect(path?.getAttribute('stroke')).toBe('var(--pending)');
    expect(path?.getAttribute('stroke-dasharray')).toBe('5 4');
  });

  it('resolved ok arrow is solid green', () => {
    const { container } = render(
      <IntentArrows intents={[intent({ outcome: 'ok' })]} positions={positions} />,
    );
    const path = container.querySelector('[data-testid="intent-arrow-ev_420_0"]');
    expect(path?.getAttribute('stroke')).toBe('var(--upheld)');
    expect(path?.hasAttribute('stroke-dasharray')).toBe(false);
  });

  it('resolved failed arrow is solid red with a floating "failed" chip', () => {
    render(<IntentArrows intents={[intent({ outcome: 'failed' })]} positions={positions} />);
    expect(screen.getByText('failed')).toBeInTheDocument();
    const path = screen.getByTestId('intent-arrow-ev_420_0');
    expect(path.getAttribute('stroke')).toBe('var(--conflict)');
    expect(path.hasAttribute('stroke-dasharray')).toBe(false);
  });

  it('does not show the "failed" chip while still pending', () => {
    render(<IntentArrows intents={[intent({ outcome: 'pending' })]} positions={positions} />);
    expect(screen.queryByText('failed')).not.toBeInTheDocument();
  });

  it('self/local intent (toLoc: null) renders a ring on the actor node, dashed while pending', () => {
    render(
      <IntentArrows
        intents={[intent({ toLoc: null, targetLabel: null, outcome: 'pending' })]}
        positions={positions}
      />,
    );
    const ring = screen.getByTestId('intent-ring-ev_420_0');
    expect(ring.tagName).toBe('circle');
    expect(ring.getAttribute('stroke-dasharray')).toBe('5 4');
  });

  it('self/local ring is solid once resolved', () => {
    render(
      <IntentArrows
        intents={[intent({ toLoc: null, targetLabel: null, outcome: 'ok' })]}
        positions={positions}
      />,
    );
    const ring = screen.getByTestId('intent-ring-ev_420_0');
    expect(ring.hasAttribute('stroke-dasharray')).toBe(false);
  });

  it('renders a ring, not nothing, when the target resolves to the actor’s own location', () => {
    render(
      <IntentArrows
        intents={[intent({ toLoc: 'olympus', targetLabel: 'hera', outcome: 'ok' })]}
        positions={positions}
      />,
    );
    expect(screen.queryByTestId('intent-arrow-ev_420_0')).not.toBeInTheDocument();
    expect(screen.getByTestId('intent-ring-ev_420_0')).toBeInTheDocument();
  });

  it('past-tick view hides pending intents entirely, showing only final states', () => {
    render(
      <IntentArrows
        intents={[intent({ outcome: 'pending' }), intent({ id: 'ev_420_1', outcome: 'ok' })]}
        positions={positions}
        pastTick
      />,
    );
    expect(screen.queryByTestId('intent-arrow-ev_420_0')).not.toBeInTheDocument();
    expect(screen.getByTestId('intent-arrow-ev_420_1')).toBeInTheDocument();
  });

  it('hides everything when show is false', () => {
    const { container } = render(
      <IntentArrows intents={[intent({})]} positions={positions} show={false} />,
    );
    expect(container.querySelector('svg')).toBeNull();
  });
});

describe('TravelingToken (visual transition smoke test)', () => {
  it('sits at the "from" position before arriving, transitioning over durationMs', () => {
    const { container } = render(
      <TravelingToken
        badge={{ name: 'Zeus', faction: 'olympus' }}
        from={{ x: 50, y: 18 }}
        to={{ x: 30, y: 70 }}
        durationMs={640}
        arrived={false}
      />,
    );
    const token = container.querySelector('[data-testid="traveling-token"]') as HTMLElement;
    expect(token.style.left).toBe('50%');
    expect(token.style.top).toBe('18%');
    expect(token.style.transition).toContain('640ms');
  });

  it('animates to the "to" position once arrived', () => {
    const { container } = render(
      <TravelingToken
        badge={{ name: 'Zeus', faction: 'olympus' }}
        from={{ x: 50, y: 18 }}
        to={{ x: 30, y: 70 }}
        durationMs={640}
        arrived
      />,
    );
    const token = container.querySelector('[data-testid="traveling-token"]') as HTMLElement;
    expect(token.style.left).toBe('30%');
    expect(token.style.top).toBe('70%');
  });
});

describe('Plate: traveling-token animation lifecycle (fake timers)', () => {
  const positions = { olympus: { x: 50, y: 18 }, thebes: { x: 30, y: 70 } };
  const world = makeWorld({ zeus: agent({ location: 'thebes' }) });

  function baseProps(overrides: Partial<PlateProps> = {}): PlateProps {
    return {
      scenario: SCENARIO,
      world,
      events: [],
      intents: [],
      positions,
      expanded: {},
      onSelectPlace: () => {},
      onClearSelection: () => {},
      onSelectAgent: () => {},
      selectedPlace: null,
      showIntentOverlay: true,
      showMortalDensity: true,
      onToggleIntentOverlay: () => {},
      onToggleMortalDensity: () => {},
      pastTick: false,
      tick: TICK,
      liveTick: TICK,
      motion: 'motion',
      ...overrides,
    };
  }

  const movedEvent = makeEvent({
    tick: TICK,
    seq: 5,
    type: 'agent.moved',
    actor: 'zeus',
    payload: { from: 'olympus', to: 'thebes' },
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('a live-edge agent.moved batch spawns a traveling token that unmounts after its computed duration', () => {
    const { rerender, container } = render(<Plate {...baseProps({ events: [] })} />);
    expect(container.querySelector('[data-testid="traveling-token"]')).toBeNull();

    act(() => {
      rerender(<Plate {...baseProps({ events: [movedEvent] })} />);
    });
    expect(container.querySelector('[data-testid="traveling-token"]')).not.toBeNull();

    // cost(olympus -> thebes) = 2, so durationMs = 640; cleanup fires at durationMs + 400 = 1040.
    act(() => {
      vi.advanceTimersByTime(1039);
    });
    expect(container.querySelector('[data-testid="traveling-token"]')).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(container.querySelector('[data-testid="traveling-token"]')).toBeNull();
  });

  it('unmounting mid-flight cleans up its RAF/timer without a state-update-after-unmount warning', () => {
    const { rerender, unmount } = render(<Plate {...baseProps({ events: [] })} />);
    act(() => {
      rerender(<Plate {...baseProps({ events: [movedEvent] })} />);
    });

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    unmount();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(errorSpy).not.toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it('data-motion="instant" zero-durations the transition', () => {
    const { rerender, container } = render(
      <Plate {...baseProps({ events: [], motion: 'instant' })} />,
    );
    act(() => {
      rerender(<Plate {...baseProps({ events: [movedEvent], motion: 'instant' })} />);
    });
    const token = container.querySelector('[data-testid="traveling-token"]') as HTMLElement;
    expect(token).not.toBeNull();
    expect(token.style.transition).toContain('0ms');
    // Still cleans up on its own (cleanup timer floors at the 400ms post-arrival buffer).
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(container.querySelector('[data-testid="traveling-token"]')).toBeNull();
  });
});

describe('MapView: side panel world <-> place mode', () => {
  it('starts in world mode and switches to place mode on a location click', () => {
    vi.mocked(computeProjections).mockImplementation(() =>
      makeProjections(makeWorld({ zeus: agent({ location: 'olympus' }) })),
    );
    render(<MapView />);
    expect(screen.getByTestId('side-panel')).toHaveTextContent('world');

    fireEvent.click(screen.getByTitle('Olympus'));
    expect(screen.getByTestId('side-panel')).toHaveTextContent('olympus');
  });

  it('clicking the empty plate clears the place selection back to world mode', () => {
    vi.mocked(computeProjections).mockImplementation(() =>
      makeProjections(makeWorld({ zeus: agent({ location: 'olympus' }) })),
    );
    useStore.setState({
      selection: { view: 'map', agent: null, place: 'olympus', tab: null, level: 'list' },
    });
    render(<MapView />);
    expect(screen.getByTestId('side-panel')).toHaveTextContent('olympus');

    fireEvent.click(screen.getByTestId('map-plate'));
    expect(useStore.getState().selection.place).toBeNull();
  });
});

describe('MapView: an intent row is an event link', () => {
  it('opens the declared intent in the log, at that row, with its record open', () => {
    vi.mocked(computeProjections).mockImplementation(() =>
      makeProjections(makeWorld({ zeus: agent({ location: 'olympus' }) })),
    );
    useStore.setState({
      events: [
        makeEvent({
          tick: TICK,
          seq: 3,
          type: 'action.declared',
          actor: 'zeus',
          payload: { tool: 'speak', args: {}, priority: 0 },
        }),
      ],
    });
    render(<MapView />);
    fireEvent.click(screen.getByTitle(`Open ev_${TICK}_3 in the event log`));
    const state = useStore.getState();
    expect(state.selection.view).toBe('log');
    expect(state.logSelection).toBe(`event:ev_${TICK}_3`);
    expect(state.detail).toEqual([`event:ev_${TICK}_3`]);
  });
});
describe('MapView: legend mortal-density swatch is a plain dot, not a glyph', () => {
  it('renders a colored dot span for the mortal-density legend row', () => {
    vi.mocked(computeProjections).mockImplementation(() =>
      makeProjections(makeWorld({ zeus: agent({ location: 'olympus' }) })),
    );
    render(<MapView />);
    const dot = screen.getByTestId('legend-density-dot');
    expect(dot.tagName).toBe('SPAN');
    expect(dot.querySelector('svg')).toBeNull();
  });
});

describe('MapView: interference intent gets the amber operator tag', () => {
  it('renders "operator" on an intervention-flagged declared intent', () => {
    vi.mocked(computeProjections).mockImplementation(() =>
      makeProjections(makeWorld({ zeus: agent({ location: 'olympus' }) })),
    );
    useStore.setState({
      events: [
        makeEvent({
          tick: TICK,
          seq: 0,
          type: 'action.declared',
          actor: 'zeus',
          intervention: true,
          payload: { tool: 'speak', args: {}, priority: 0 },
        }),
      ],
    });
    render(<MapView />);
    expect(screen.getByText('operator')).toBeInTheDocument();
  });
});
