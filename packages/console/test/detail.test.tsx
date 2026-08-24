import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { OathState, SimEvent, WorldState } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Projections } from '../src/data/projections';
import { useStore } from '../src/data/store';
import { RecordDrawer } from '../src/views/detail/drawer';

vi.mock('../src/data/projections', () => ({
  computeProjections: vi.fn(),
}));

import { computeProjections } from '../src/data/projections';

/* The record drawer: the far end of every event link in the console. What matters here is the
   navigation contract — a record's links push, `‹` and close unwind, and an inspector jump leaves
   the drawer for the agents view rather than stacking on it. */

const RUN_ID = 'run_41';
const BRANCH = 'run_41-root';
const TICK = 418;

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

const ZEUS: WorldState['agents'][string] = {
  id: 'zeus',
  name: 'Zeus',
  domain: 'sky, oaths',
  faction: 'olympus',
  location: 'olympus',
  power: 5,
  alive: true,
  modelTier: 'opus-4.6',
  tools: [],
};

const OATH: OathState = {
  id: 'oath_71b',
  sworn_by: 'zeus',
  sworn_to: null,
  tick_sworn: 409,
  condition: 'no god crosses the Styx unbidden',
  penalty: 2,
  status: 'active',
};

function makeProjections(oaths: OathState[] = [OATH]): Projections {
  return {
    world: {
      tick: TICK,
      agents: { zeus: ZEUS },
      locations: {
        olympus: {
          id: 'olympus',
          name: 'Olympus',
          connections: {},
          capacity: null,
          properties: {},
          population: 0,
          worship: {},
        },
      },
      oaths,
      activeTriggers: [],
    },
    beliefs: {},
    trust: {},
    worship: { byRegion: {}, total: {} },
    divergence: { perAgent: {}, total: 0 },
  };
}

const SWEARING = makeEvent({
  tick: 411,
  seq: 2,
  type: 'oath.sworn',
  actor: 'zeus',
  target: 'oath_71b',
  location: 'olympus',
});

afterEach(() => {
  cleanup();
  useStore.getState().reset();
  vi.mocked(computeProjections).mockReset();
});

beforeEach(() => {
  vi.mocked(computeProjections).mockReturnValue(makeProjections());
  useStore.setState({
    // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for drawer tests
    scenario: {} as any,
    runId: RUN_ID,
    branch: BRANCH,
    tick: TICK,
    liveTick: TICK,
    events: [SWEARING],
  });
});

describe('closed drawer', () => {
  it('renders nothing with an empty stack', () => {
    const { container } = render(<RecordDrawer />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('open record', () => {
  it('renders the record on top of the stack', () => {
    useStore.setState({ detail: ['event:ev_411_2'] });
    render(<RecordDrawer />);
    expect(screen.getByText('event')).toBeInTheDocument();
    expect(screen.getByText('ev_411_2')).toBeInTheDocument();
    expect(screen.getByText('t411')).toBeInTheDocument();
    expect(screen.getByText('swears → oath_71b')).toBeInTheDocument();
    expect(screen.getByText('what this touches')).toBeInTheDocument();
  });

  it('pushes a link onto the stack and walks back off it', () => {
    useStore.setState({ detail: ['event:ev_411_2'] });
    render(<RecordDrawer />);
    fireEvent.click(screen.getByText('no god crosses the Styx unbidden'));
    expect(useStore.getState().detail).toEqual(['event:ev_411_2', 'oath:oath_71b']);

    fireEvent.click(screen.getByTitle('Back — esc'));
    expect(useStore.getState().detail).toEqual(['event:ev_411_2']);
  });

  it('offers no back button at the bottom of the stack', () => {
    useStore.setState({ detail: ['event:ev_411_2'] });
    render(<RecordDrawer />);
    expect(screen.queryByTitle('Back — esc')).not.toBeInTheDocument();
  });

  it('closes the whole stack and clears the log selection', () => {
    useStore.setState({ detail: ['event:ev_411_2'], logSelection: 'event:ev_411_2' });
    render(<RecordDrawer />);
    fireEvent.click(screen.getByTitle('Close — esc'));
    expect(useStore.getState().detail).toEqual([]);
    expect(useStore.getState().logSelection).toBeNull();
  });

  it('leaves the drawer for the agents view on an inspector jump', () => {
    useStore.setState({ detail: ['event:ev_411_2'] });
    render(<RecordDrawer />);
    fireEvent.click(screen.getByText('Reasoning trace'));
    expect(useStore.getState().selection).toMatchObject({
      view: 'agents',
      level: 'detail',
      agent: 'zeus',
      tab: 'reasoning',
    });
    expect(useStore.getState().detail).toEqual([]);
  });

  it('says so rather than erroring when the record is outside the folded window', () => {
    useStore.setState({ detail: ['event:ev_999_0'] });
    render(<RecordDrawer />);
    expect(screen.getByText(/Nothing to open at t418/)).toBeInTheDocument();
  });
});
