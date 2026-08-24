import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { OathState, SimEvent, WorldState } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Projections } from '../src/data/projections';
import { useStore } from '../src/data/store';
import { AgentTable } from '../src/views/agents/table';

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
    domain: 'sky, oaths',
    faction: 'olympus',
    location: 'olympus',
    power: 5,
    alive: true,
    modelTier: 'opus-4.6',
    tools: [],
    ...overrides,
  };
}

function oath(overrides: Partial<OathState>): OathState {
  return {
    id: 'oath_1',
    sworn_by: 'zeus',
    sworn_to: null,
    tick_sworn: 400,
    condition: 'never break',
    penalty: 5,
    status: 'active',
    ...overrides,
  };
}

function makeWorld(agents: WorldState['agents'], oaths: OathState[] = []): WorldState {
  return {
    tick: TICK,
    agents,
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
      war: {
        id: 'war',
        name: 'War',
        connections: {},
        capacity: null,
        properties: {},
        population: 100,
        worship: {},
      },
    },
    oaths,
    activeTriggers: [],
  };
}

function makeProjections(world: WorldState, over: Partial<Projections> = {}): Projections {
  return {
    world,
    beliefs: {},
    trust: {},
    worship: { byRegion: {}, total: {} },
    divergence: { perAgent: {}, total: 0 },
    ...over,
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

/** Sets up computeProjections to answer with `current` at TICK and `prev` at TICK-1, matching
 * the table's tick-over-tick delta computation. */
function mockProjections(current: Projections, prev: Projections = current) {
  vi.mocked(computeProjections).mockImplementation((_s, _e, _b, t) =>
    t === TICK ? current : prev,
  );
}

afterEach(() => {
  cleanup();
  useStore.getState().reset();
  vi.mocked(computeProjections).mockReset();
});

beforeEach(() => {
  useStore.setState({
    // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for agent-table tests
    scenario: {} as any,
    branch: BRANCH,
    tick: TICK,
    liveTick: TICK,
    events: [],
  });
});

describe('agent table sort toggles', () => {
  const world = makeWorld({
    zeus: agent({ id: 'zeus', name: 'Zeus', power: 5 }),
    hera: agent({ id: 'hera', name: 'Hera', power: 2 }),
    poseidon: agent({ id: 'poseidon', name: 'Poseidon', power: 8 }),
  });

  const proj = makeProjections(world, {
    worship: {
      byRegion: {},
      total: { zeus: 0.2, hera: 0.5, poseidon: 0.1 },
    },
    divergence: { perAgent: { zeus: 1, hera: 3, poseidon: 0 }, total: 4 },
  });

  // oaths: 2 for zeus, 0 for hera, 1 for poseidon
  const worldWithOaths = {
    ...world,
    oaths: [
      oath({ id: 'o1', sworn_by: 'zeus' }),
      oath({ id: 'o2', sworn_by: 'zeus' }),
      oath({ id: 'o3', sworn_by: 'poseidon' }),
    ],
  };
  const projWithOaths = { ...proj, world: worldWithOaths };

  function namesInOrder() {
    return screen
      .getAllByRole('button')
      .map((el) => el.textContent ?? '')
      .filter((t) => ['Zeus', 'Hera', 'Poseidon'].some((n) => t.includes(n)))
      .map((t) => ['Zeus', 'Hera', 'Poseidon'].find((n) => t.includes(n)));
  }

  it('defaults to power, descending', () => {
    mockProjections(projWithOaths);
    render(<AgentTable />);
    expect(namesInOrder()).toEqual(['Poseidon', 'Zeus', 'Hera']);
  });

  it('sorts by worship, descending', () => {
    mockProjections(projWithOaths);
    render(<AgentTable />);
    fireEvent.click(screen.getByRole('button', { name: 'worship' }));
    expect(namesInOrder()).toEqual(['Hera', 'Zeus', 'Poseidon']);
  });

  it('sorts by divergence, descending', () => {
    mockProjections(projWithOaths);
    render(<AgentTable />);
    fireEvent.click(screen.getByRole('button', { name: 'divergence' }));
    expect(namesInOrder()).toEqual(['Hera', 'Zeus', 'Poseidon']);
  });

  it('sorts by oaths, descending', () => {
    mockProjections(projWithOaths);
    render(<AgentTable />);
    fireEvent.click(screen.getByRole('button', { name: 'oaths' }));
    expect(namesInOrder()).toEqual(['Zeus', 'Poseidon', 'Hera']);
  });
});

describe('divergence pill', () => {
  it('is red-tinted only for agents with divergence > 0', () => {
    const world = makeWorld({
      zeus: agent({ id: 'zeus', name: 'Zeus' }),
      hera: agent({ id: 'hera', name: 'Hera' }),
    });
    mockProjections(
      makeProjections(world, { divergence: { perAgent: { zeus: 2, hera: 0 }, total: 2 } }),
    );
    render(<AgentTable />);
    const zeusPill = screen.getByText('2');
    expect(zeusPill.style.background).toBe('var(--conflict-fill)');
    expect(zeusPill.style.color).toBe('var(--conflict-hi)');
    const heraPill = screen.getByText('0');
    expect(heraPill.style.background).toBe('transparent');
  });
});

describe('dead agents', () => {
  it('renders an inactive badge and vacated-tick location, excluded from divergence styling', () => {
    const world = makeWorld({
      ares: agent({ id: 'ares', name: 'Ares', alive: false, domain: 'war' }),
      zeus: agent({ id: 'zeus', name: 'Zeus' }),
    });
    useStore.setState({
      events: [makeEvent({ tick: 402, seq: 0, type: 'agent.died', actor: 'ares', target: 'ares' })],
    });
    mockProjections(makeProjections(world));
    render(<AgentTable />);
    expect(screen.getByText('vacated t402')).toBeInTheDocument();
    expect(screen.getByText('1 live · 1 dead')).toBeInTheDocument();
  });
});

describe('death alert footer', () => {
  it('names contenders who moved into the vacated top-worship region', () => {
    const world = makeWorld({
      ares: agent({ id: 'ares', name: 'Ares', alive: false, domain: 'war' }),
      athena: agent({ id: 'athena', name: 'Athena' }),
      hades: agent({ id: 'hades', name: 'Hades' }),
    });
    useStore.setState({
      events: [
        makeEvent({ tick: 402, seq: 0, type: 'agent.died', actor: 'ares', target: 'ares' }),
        makeEvent({
          tick: 414,
          seq: 0,
          type: 'agent.moved',
          actor: 'athena',
          payload: { from: 'olympus', to: 'war' },
        }),
        makeEvent({
          tick: 414,
          seq: 1,
          type: 'agent.moved',
          actor: 'hades',
          payload: { from: 'olympus', to: 'war' },
        }),
      ],
    });
    mockProjections(
      makeProjections(world, {
        worship: { byRegion: { war: { ares: 0.9 }, olympus: { ares: 0.1 } }, total: {} },
      }),
    );
    render(<AgentTable />);
    expect(
      screen.getByText(
        'Ares died at t402. war is unclaimed: Athena and Hades both moved toward the vacancy at t414.',
      ),
    ).toBeInTheDocument();
  });

  it('pins the vacancy region at the death tick, not the (later) selected tick', () => {
    const deathTick = 402;
    const world = makeWorld({
      ares: agent({ id: 'ares', name: 'Ares', alive: false, domain: 'war' }),
      athena: agent({ id: 'athena', name: 'Athena' }),
    });
    useStore.setState({
      events: [
        makeEvent({ tick: deathTick, seq: 0, type: 'agent.died', actor: 'ares', target: 'ares' }),
        makeEvent({
          tick: 414,
          seq: 0,
          type: 'agent.moved',
          actor: 'athena',
          payload: { from: 'olympus', to: 'war' },
        }),
      ],
    });
    // At death, ares's top-worship region was `war`. By the selected tick, worship has drifted
    // so `olympus` now reads higher for ares (a dead god obviously isn't earning worship, but
    // this stands in for any worship drift between death and now) — the footer must still
    // name `war`, matching Athena's move into it, not `olympus`.
    const atSelectedTick = makeProjections(world, {
      worship: { byRegion: { war: { ares: 0.1 }, olympus: { ares: 0.9 } }, total: {} },
    });
    const atDeathTick = makeProjections(world, {
      worship: { byRegion: { war: { ares: 0.9 }, olympus: { ares: 0.1 } }, total: {} },
    });
    vi.mocked(computeProjections).mockImplementation((_s, _e, _b, t) =>
      t === deathTick ? atDeathTick : atSelectedTick,
    );
    render(<AgentTable />);
    expect(
      screen.getByText(
        'Ares died at t402. war is unclaimed: Athena moved toward the vacancy at t414.',
      ),
    ).toBeInTheDocument();
  });

  it('reads gracefully with zero contenders', () => {
    const world = makeWorld({
      ares: agent({ id: 'ares', name: 'Ares', alive: false, domain: 'war' }),
    });
    useStore.setState({
      events: [makeEvent({ tick: 402, seq: 0, type: 'agent.died', actor: 'ares', target: 'ares' })],
    });
    mockProjections(makeProjections(world));
    render(<AgentTable />);
    expect(screen.getByText('Ares died at t402. war is unclaimed.')).toBeInTheDocument();
  });

  it('is hidden when there is no recent death', () => {
    const world = makeWorld({ zeus: agent({ id: 'zeus', name: 'Zeus' }) });
    mockProjections(makeProjections(world));
    render(<AgentTable />);
    expect(screen.queryByText(/is unclaimed/)).not.toBeInTheDocument();
  });

  it('is hidden once the death falls outside the 20-tick alert window', () => {
    const world = makeWorld({
      ares: agent({ id: 'ares', name: 'Ares', alive: false, domain: 'war' }),
    });
    useStore.setState({
      tick: TICK,
      events: [
        makeEvent({ tick: TICK - 25, seq: 0, type: 'agent.died', actor: 'ares', target: 'ares' }),
      ],
    });
    mockProjections(makeProjections(world));
    render(<AgentTable />);
    expect(screen.queryByText(/is unclaimed/)).not.toBeInTheDocument();
  });
});

describe('row selection', () => {
  it('drills into the agent detail level on click', () => {
    const world = makeWorld({ zeus: agent({ id: 'zeus', name: 'Zeus' }) });
    mockProjections(makeProjections(world));
    render(<AgentTable />);
    fireEvent.click(screen.getByText('Zeus'));
    expect(useStore.getState().selection).toMatchObject({
      view: 'agents',
      level: 'detail',
      agent: 'zeus',
    });
  });
});
