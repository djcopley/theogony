import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  AgentState,
  Belief,
  OathState,
  SimEvent,
  TrustMatrix,
  WorldState,
} from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/data/api';
import type { Projections } from '../src/data/projections';
import { useStore } from '../src/data/store';
import { AgentsView } from '../src/views/agents/index';

vi.mock('../src/data/projections', () => ({
  computeProjections: vi.fn(),
}));
vi.mock('../src/data/api', () => ({
  api: { agentContext: vi.fn() },
}));

import { computeProjections } from '../src/data/projections';

const RUN_ID = 'run_41';
const BRANCH = 'run_41-root';
const TICK = 420;

function agentState(overrides: Partial<AgentState>): AgentState {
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

const ZEUS = agentState({});
const HERMES = agentState({
  id: 'hermes',
  name: 'Hermes',
  domain: 'messenger',
  faction: 'sea',
  location: 'aegean',
});

function oath(overrides: Partial<OathState>): OathState {
  return {
    id: 'oath_71b',
    sworn_by: 'zeus',
    sworn_to: 'hermes',
    tick_sworn: 400,
    condition: 'never break the styx',
    penalty: 5,
    status: 'active',
    ...overrides,
  };
}

function makeWorld(overrides: Partial<WorldState> = {}): WorldState {
  return {
    tick: TICK,
    agents: { zeus: ZEUS, hermes: HERMES },
    locations: {},
    oaths: [],
    activeTriggers: [],
    ...overrides,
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

function makeProjections(over: Partial<Projections> = {}): Projections {
  return {
    world: makeWorld(),
    beliefs: {},
    trust: { trust: {}, debt: {} },
    worship: { byRegion: {}, total: {} },
    divergence: { perAgent: {}, total: 0 },
    ...over,
  };
}

afterEach(() => {
  cleanup();
  useStore.getState().reset();
  vi.mocked(computeProjections).mockReset();
  vi.mocked(api.agentContext).mockReset();
});

function setup(proj: Projections, tab: string | null = null) {
  vi.mocked(computeProjections).mockReturnValue(proj);
  vi.mocked(api.agentContext).mockResolvedValue({ prompt: '', response: null, modelCall: null });
  useStore.setState({
    // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for inspector tests
    scenario: {} as any,
    runId: RUN_ID,
    branch: BRANCH,
    tick: TICK,
    liveTick: TICK,
    phase: 'resolved',
    events: [],
    selection: { view: 'agents', level: 'detail', agent: 'zeus', place: null, tab },
  });
}

describe('empty selection', () => {
  it('falls back to the agent table when no agent is selected', () => {
    vi.mocked(computeProjections).mockReturnValue(makeProjections());
    useStore.setState({
      // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub
      scenario: {} as any,
      runId: RUN_ID,
      branch: BRANCH,
      tick: TICK,
      selection: { view: 'agents', level: 'detail', agent: null, place: null, tab: null },
    });
    render(<AgentsView />);
    expect(screen.getByText('select an agent to open its detail')).toBeInTheDocument();
  });
});

describe('assembled context tab', () => {
  it('renders the prompt byte-equal to the fetched string', async () => {
    const prompt = '# SYSTEM\nYou are Zeus.\n\n# WORLD AS KNOWN TO YOU\nhermes is at aegean.\n';
    setup(makeProjections());
    vi.mocked(api.agentContext).mockResolvedValue({ prompt, response: null, modelCall: null });
    render(<AgentsView />);
    await waitFor(() => expect(screen.getByTestId('assembled-context')).toBeInTheDocument());
    const block = screen.getByTestId('assembled-context');
    expect(block.textContent).toBe(prompt);
  });

  it('shows a muted line when the agent did not think this tick', async () => {
    setup(makeProjections());
    vi.mocked(api.agentContext).mockRejectedValue(new Error('404'));
    render(<AgentsView />);
    await waitFor(() => expect(screen.getByText('no model call this tick')).toBeInTheDocument());
  });

  it('flags only lines containing a divergent belief subject, leaving the block verbatim', async () => {
    const prompt =
      '# BELIEFS\nhermes is at olympus.\nzeus is at olympus.\n\n# INSTRUCTION\nact now.\n';

    const belief: Belief = {
      subject: 'hermes',
      claim: 'location-of:hermes=olympus',
      confidence: 1,
      source: 'witnessed',
      tickLearned: 400,
      truthful: true,
    };
    const world = makeWorld({
      agents: {
        zeus: ZEUS,
        hermes: agentState({ id: 'hermes', name: 'Hermes', location: 'aegean' }),
      },
    });
    setup(makeProjections({ world, beliefs: { zeus: [belief] } }));
    vi.mocked(api.agentContext).mockResolvedValue({ prompt, response: null, modelCall: null });
    render(<AgentsView />);
    await waitFor(() => expect(screen.getByTestId('assembled-context')).toBeInTheDocument());

    // the flagged line ("hermes is at olympus.") gets a divergence chip; the un-flagged
    // "zeus is at olympus." line does not.
    const chips = screen.getAllByText(/divergence ·/);
    expect(chips.length).toBe(1);
    // the verbatim block itself is untouched by the flag.
    expect(screen.getByTestId('assembled-context').textContent).toBe(prompt);
  });
});

describe('reasoning tab', () => {
  it('shows the fallback note when the tier has no response text', async () => {
    setup(makeProjections(), 'reasoning');
    vi.mocked(api.agentContext).mockResolvedValue({ prompt: 'x', response: null, modelCall: null });
    render(<AgentsView />);
    await waitFor(() => expect(screen.getByText('disabled at this tier')).toBeInTheDocument());
  });

  it('renders response paragraphs when present', async () => {
    setup(makeProjections(), 'reasoning');
    vi.mocked(api.agentContext).mockResolvedValue({
      prompt: 'x',
      response: { text: 'First paragraph.\n\nSecond paragraph.' },
      modelCall: null,
    });
    render(<AgentsView />);
    await waitFor(() => expect(screen.getByText('First paragraph.')).toBeInTheDocument());
    expect(screen.getByText('Second paragraph.')).toBeInTheDocument();
  });
});

describe('intent & tools tab', () => {
  it('shows — when there is no declaration this tick', () => {
    setup(makeProjections(), 'intent');
    render(<AgentsView />);
    expect(screen.getByText('no declaration this tick')).toBeInTheDocument();
    expect(screen.getAllByText('—').length).toBeGreaterThan(0);
  });

  it('shows upheld/failed once resolved, and pending tool-call results before that', () => {
    const events: SimEvent[] = [
      makeEvent({
        tick: TICK,
        seq: 0,
        type: 'action.declared',
        actor: 'zeus',
        payload: { tool: 'smite', args: { target: 'hermes' }, priority: 1 },
      }),
      makeEvent({
        tick: TICK,
        seq: 1,
        type: 'action.resolved',
        actor: 'zeus',
        payload: { tool: 'smite', declaredSeq: 0, outcome: 'ok' },
      }),
    ];
    setup(makeProjections(), 'intent');
    useStore.setState({ events });
    render(<AgentsView />);
    expect(screen.getByText('upheld')).toBeInTheDocument();
    expect(screen.getByText('declares → smite')).toBeInTheDocument();
  });

  it('shows the unresolved-declaration text before resolution', () => {
    const events: SimEvent[] = [
      makeEvent({
        tick: TICK,
        seq: 0,
        type: 'action.declared',
        actor: 'zeus',
        payload: { tool: 'smite', args: {}, priority: 1 },
      }),
    ];
    setup(makeProjections(), 'intent');
    useStore.setState({ events });
    render(<AgentsView />);
    expect(screen.getByText('unresolved — declaration phase')).toBeInTheDocument();
    expect(screen.getByText('pending')).toBeInTheDocument();
  });
});

describe('beliefs tab', () => {
  it('marks a divergent belief row and an agreeing one', () => {
    const beliefs: Belief[] = [
      {
        subject: 'hermes',
        claim: 'location-of:hermes=olympus',
        confidence: 1,
        source: 'witnessed',
        tickLearned: 400,
        truthful: true,
      },
      {
        subject: 'zeus',
        claim: 'location-of:zeus=olympus',
        confidence: 1,
        source: 'witnessed',
        tickLearned: 400,
        truthful: true,
      },
    ];
    const world = makeWorld({
      agents: {
        zeus: ZEUS,
        hermes: agentState({ id: 'hermes', name: 'Hermes', location: 'aegean' }),
      },
    });
    setup(makeProjections({ world, beliefs: { zeus: beliefs } }), 'beliefs');
    render(<AgentsView />);
    expect(screen.getByText('divergence')).toBeInTheDocument();
    expect(screen.getByText('agrees')).toBeInTheDocument();
  });
});

describe('inbox tab', () => {
  const cases: ['genuine' | 'injected' | 'forged', string][] = [
    ['genuine', 'authentic'],
    ['injected', 'operator-injected'],
    ['forged', 'operator-falsified'],
  ];

  it.each(cases)('maps provenance %s to the %s pill', (provenance, label) => {
    const events: SimEvent[] = [
      makeEvent({
        tick: TICK,
        seq: 0,
        type: 'message.sent',
        actor: 'hermes',
        payload: { from: 'hermes', to: 'zeus', body: 'hail', provenance },
      }),
    ];
    setup(makeProjections(), 'inbox');
    useStore.setState({ events });
    render(<AgentsView />);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});

describe('trust & oaths tab', () => {
  it('renders a trust row toward every other agent and the empty-oaths line', () => {
    const trust: TrustMatrix = { trust: { zeus: { hermes: 0.5 } }, debt: {} };
    setup(makeProjections({ trust }), 'trust');
    render(<AgentsView />);
    // 'Hermes' now also appears as an <option> in the rail's whisper-recipient select — assert
    // presence, not uniqueness.
    expect(screen.getAllByText('Hermes').length).toBeGreaterThan(0);
    expect(
      screen.getByText('No oaths held. This agent has never bound itself.'),
    ).toBeInTheDocument();
  });

  it('renders the oaths grid when the agent has sworn one', () => {
    const world = makeWorld({ oaths: [oath({})] });
    setup(makeProjections({ world }), 'trust');
    render(<AgentsView />);
    expect(screen.getByText('never break the styx')).toBeInTheDocument();
    expect(screen.getByText('active')).toBeInTheDocument();
  });
});

describe('ledger tab', () => {
  it('aggregates this tick power.changed events by reason with a net line', () => {
    const events: SimEvent[] = [
      makeEvent({
        tick: TICK,
        seq: 0,
        type: 'power.changed',
        payload: { agent: 'zeus', delta: 4, reason: 'worship' },
      }),
      makeEvent({
        tick: TICK,
        seq: 1,
        type: 'power.changed',
        payload: { agent: 'zeus', delta: -2, reason: 'tool-cost' },
      }),
    ];
    setup(makeProjections(), 'ledger');
    useStore.setState({ events });
    render(<AgentsView />);
    expect(screen.getByText('worship received')).toBeInTheDocument();
    expect(screen.getByText('tool costs')).toBeInTheDocument();
    expect(screen.getByText('+2')).toBeInTheDocument();
  });
});

describe('rail', () => {
  it('renders the whisper and possession levers live, prefilled to the inspected agent', () => {
    setup(makeProjections());
    render(<AgentsView />);
    expect(screen.getByText('Whisper to Zeus')).toBeInTheDocument();
    expect(screen.getByText('Take possession of Zeus')).toBeInTheDocument();
    // Task 20 wires these to the real intervention client — no more hardcoded blocked reason.
    expect(screen.queryByText('levers arrive with the intervention panel')).not.toBeInTheDocument();
  });

  it("shows the inspected agent's portrait plate, credited to Commons", () => {
    setup(makeProjections());
    render(<AgentsView />);
    const img = screen.getByRole('img', { name: /Zeus of Otricoli/ });
    expect(img).toHaveAttribute(
      'src',
      expect.stringContaining('commons.wikimedia.org/wiki/Special:FilePath/'),
    );
    expect(
      screen.getByText('Zeus of Otricoli, Pio-Clementino · Wikimedia Commons'),
    ).toBeInTheDocument();
  });
});

/* The combined agents workflow: the table and one agent's detail are two levels of one view, so
   moving between them and between agents never leaves the view. */
describe('agents navigation', () => {
  it('breadcrumbs back to the table from the header', () => {
    setup(makeProjections());
    render(<AgentsView />);
    fireEvent.click(screen.getByRole('button', { name: 'agents' }));
    expect(useStore.getState().selection).toMatchObject({ view: 'agents', level: 'list' });
  });

  it('breadcrumbs back to the table from the switcher column', () => {
    setup(makeProjections());
    render(<AgentsView />);
    fireEvent.click(screen.getByRole('button', { name: '‹ all agents' }));
    expect(useStore.getState().selection.level).toBe('list');
  });

  it('keeps every other agent one click away in the switcher column', () => {
    setup(makeProjections({ divergence: { perAgent: { hermes: 2 }, total: 2 } }));
    render(<AgentsView />);
    expect(screen.getByText('2 diverged')).toBeInTheDocument();
    fireEvent.click(screen.getByTitle('Hermes · messenger — aegean'));
    expect(useStore.getState().selection).toMatchObject({ level: 'detail', agent: 'hermes' });
  });

  it('steps to the next and previous agent, wrapping in id order', () => {
    setup(makeProjections());
    render(<AgentsView />);
    // id order is hermes, zeus — so "next" from zeus wraps to hermes.
    fireEvent.click(screen.getByTitle('Next agent'));
    expect(useStore.getState().selection.agent).toBe('hermes');
    fireEvent.click(screen.getByTitle('Previous agent'));
    expect(useStore.getState().selection.agent).toBe('zeus');
  });

  it('keeps the tab when switching agents, so a comparison stays on one tab', () => {
    setup(makeProjections(), 'trust');
    render(<AgentsView />);
    fireEvent.click(screen.getByTitle('Next agent'));
    expect(useStore.getState().selection).toMatchObject({ agent: 'hermes', tab: 'trust' });
  });

  it('marks a dead agent in the switcher instead of dropping it', () => {
    const world = makeWorld({
      agents: { zeus: ZEUS, hermes: agentState({ ...HERMES, alive: false }) },
    });
    setup(makeProjections({ world }));
    render(<AgentsView />);
    expect(screen.getByText('dead')).toBeInTheDocument();
  });
});
