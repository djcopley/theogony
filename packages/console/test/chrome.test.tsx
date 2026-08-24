import { cleanup, render, screen } from '@testing-library/react';
import type { TickPhase } from '@theogony/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Banner } from '../src/chrome/banner';
import { TopBar } from '../src/chrome/top-bar';
import { useStore } from '../src/data/store';

vi.mock('../src/data/projections', () => ({
  computeProjections: vi.fn(() => ({
    world: {},
    beliefs: {},
    trust: {},
    worship: {},
    divergence: { perAgent: {}, total: mockDivergenceTotal },
  })),
}));

let mockDivergenceTotal = 0;

afterEach(() => {
  cleanup();
  useStore.getState().reset();
  mockDivergenceTotal = 0;
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify({}), { status: 200 }))),
  );
  useStore.getState().adoptRun({
    runId: 'run_41',
    branch: 'run_41-root',
    // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for chrome tests
    scenario: {} as any,
    status: {
      tick: 418,
      phase: 'declared',
      runStatus: 'active',
      agents: [],
      tokens: { perTick: 41, total: 1836 },
    },
    events: [],
    branches: [],
  });
});

describe('TopBar phase pills', () => {
  const PILLS = ['DECLARATION', 'RESOLUTION', 'CONSEQUENCE'] as const;

  function pillStates(): Record<string, 'active' | 'complete' | 'pending'> {
    const states: Record<string, 'active' | 'complete' | 'pending'> = {};
    for (const label of PILLS) {
      const background = screen.getByText(label).style.background;
      states[label] = background.includes('color-mix')
        ? 'active'
        : background === 'transparent'
          ? 'pending'
          : 'complete';
    }
    return states;
  }

  const cases: [TickPhase, 'DECLARATION' | 'RESOLUTION' | 'CONSEQUENCE'][] = [
    ['assembling', 'DECLARATION'],
    ['thinking', 'DECLARATION'],
    ['declared', 'DECLARATION'],
    ['resolving', 'RESOLUTION'],
    ['resolved', 'RESOLUTION'],
    ['mortals', 'CONSEQUENCE'],
    ['narrated', 'CONSEQUENCE'],
  ];

  it.each(cases)('marks %s active on the %s pill and earlier pills complete', (phase, active) => {
    useStore.setState({ phase });
    render(<TopBar />);
    const states = pillStates();
    const activeIdx = PILLS.indexOf(active);
    for (const [i, label] of PILLS.entries()) {
      expect(states[label]).toBe(
        i < activeIdx ? 'complete' : i === activeIdx ? 'active' : 'pending',
      );
    }
    cleanup();
  });

  it('shows all three pills complete when reviewing a finished tick', () => {
    useStore.setState({ phase: 'thinking', tick: 410, liveTick: 418 });
    render(<TopBar />);
    expect(pillStates()).toEqual({
      DECLARATION: 'complete',
      RESOLUTION: 'complete',
      CONSEQUENCE: 'complete',
    });
  });

  it('describes the selected tick, not the live tick, while reviewing', () => {
    useStore.setState({
      phase: 'thinking',
      tick: 417,
      liveTick: 418,
      events: [
        {
          runId: 'run_41',
          branchId: 'run_41-root',
          tick: 417,
          seq: 0,
          type: 'tick.phase',
          actor: null,
          target: null,
          location: null,
          visibility: { kind: 'public' },
          payload: { phase: 'resolving' },
          intervention: false,
        },
      ],
    });
    render(<TopBar />);
    expect(pillStates().CONSEQUENCE).toBe('complete');
  });
});

describe('TopBar divergence alarm', () => {
  it('is not lit below the threshold', () => {
    mockDivergenceTotal = 1;
    render(<TopBar />);
    expect(screen.getByText('1/2')).toBeInTheDocument();
    const alarm = screen.getByTitle('Pantheon false-belief count against threshold');
    expect(alarm.style.background).toBe('transparent');
  });

  it('lights red at the threshold and routes to the agents table on click', () => {
    mockDivergenceTotal = 3;
    render(<TopBar />);
    const alarm = screen.getByTitle('Pantheon false-belief count against threshold');
    expect(screen.getByText('3/2')).toBeInTheDocument();
    expect(alarm.style.background).toBe('var(--conflict-fill)');

    expect(useStore.getState().selection.view).toBe('map');
    alarm.click();
    expect(useStore.getState().selection.view).toBe('agents');
    expect(useStore.getState().selection.level).toBe('list');
    expect(useStore.getState().agentSort).toBe('divergence');
  });
});

describe('TopBar transport', () => {
  it('disables step-back with the review-timeline tooltip', () => {
    render(<TopBar />);
    const back = screen.getByTitle('Review earlier ticks with the timeline');
    expect(back).toBeDisabled();
  });

  it('leaves step/play enabled while following the live tick', () => {
    useStore.setState({ tick: 418, liveTick: 418 });
    render(<TopBar />);
    expect(screen.getByTitle('Step one tick')).not.toBeDisabled();
    expect(screen.getByTitle('Play / hold the run')).not.toBeDisabled();
    expect(screen.queryByText(/reviewing t/)).toBeNull();
  });

  it('disables step/play with the read-only-replay refusal while reviewing, and shows the return-to-live chip', () => {
    useStore.setState({ tick: 410, liveTick: 418 });
    render(<TopBar />);
    const refusal = 'Replay is read-only while the simulation is running. Return to live to step.';
    const disabledButtons = screen.getAllByTitle(refusal);
    expect(disabledButtons).toHaveLength(2); // step + play
    for (const button of disabledButtons) {
      expect(button).toBeDisabled();
    }

    const chip = screen.getByText('reviewing t410 — return to live');
    expect(useStore.getState().tick).toBe(410);
    chip.click();
    expect(useStore.getState().tick).toBe(418);
    expect(useStore.getState().following).toBe(true);
  });
});

describe('Banner copy per run status', () => {
  it('renders nothing while active with no thinking agents and no equilibrium', () => {
    useStore.setState({ runStatus: 'active', agents: [], equilibrium: false });
    const { container } = render(<Banner />);
    expect(container.firstChild).toBeNull();
  });

  it('lists still-thinking vs declared agents', () => {
    useStore.setState({
      runStatus: 'active',
      phase: 'thinking',
      agents: [
        { agent: 'poseidon', state: 'thinking' },
        { agent: 'apollo', state: 'thinking' },
        { agent: 'zeus', state: 'declared' },
      ],
    });
    render(<Banner />);
    expect(screen.getByText(/poseidon and apollo are still thinking/)).toBeInTheDocument();
    expect(screen.getByText(/zeus has declared/)).toBeInTheDocument();
  });

  it('shows no thinking banner once the tick has narrated, even with idle agents', () => {
    useStore.setState({
      runStatus: 'active',
      phase: 'narrated',
      equilibrium: false,
      agents: [
        { agent: 'poseidon', state: 'idle' },
        { agent: 'apollo', state: 'idle' },
      ],
    });
    const { container } = render(<Banner />);
    expect(container.firstChild).toBeNull();
  });

  it('names the specific stalled cause', () => {
    useStore.setState({
      runStatus: 'stalled',
      stalledCause: 'quota',
      agents: [{ agent: 'poseidon', state: 'error', error: 'HTTP 429' }],
    });
    render(<Banner />);
    expect(screen.getByText(/poseidon: HTTP 429/)).toBeInTheDocument();
    expect(screen.getByText(/quota exhausted/)).toBeInTheDocument();
  });

  it('renders an amber budget-pause banner for a cost-ceiling paused run', () => {
    useStore.setState({
      runStatus: 'paused',
      stalledCause: 'cost-ceiling',
      agents: [{ agent: 'zeus', state: 'declared' }],
    });
    render(<Banner />);
    expect(screen.getByText('paused')).toBeInTheDocument();
    const message = screen.getByText(/token ceiling was reached/);
    expect(message).toBeInTheDocument();
    expect(message.textContent).toContain('Raise the ceiling to resume');
  });

  it('raises the ceiling and resumes play when the resume affordance is clicked', async () => {
    useStore.setState({
      runStatus: 'paused',
      stalledCause: 'cost-ceiling',
      agents: [{ agent: 'zeus', state: 'declared' }],
      scenario: { tokenCeiling: 100 } as ReturnType<typeof useStore.getState>['scenario'],
      tokens: { perTick: 10, total: 120 },
    });
    render(<Banner />);
    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>;
    fetchMock.mockClear();

    screen.getByText('raise ceiling and resume').click();

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/runs/run_41/play',
        expect.objectContaining({ method: 'POST' }),
      );
    });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/runs/run_41',
      expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ tokenCeiling: 180 }) }),
    );
  });

  it('does not show the resume affordance for a non-budget stalled cause', () => {
    useStore.setState({
      runStatus: 'paused',
      stalledCause: 'auth',
      agents: [{ agent: 'zeus', state: 'declared' }],
    });
    render(<Banner />);
    expect(screen.queryByText('raise ceiling and resume')).not.toBeInTheDocument();
  });

  it('renders nothing for a plain operator-initiated pause (no stalledCause)', () => {
    useStore.setState({
      runStatus: 'paused',
      stalledCause: undefined,
      agents: [{ agent: 'zeus', state: 'declared' }],
      equilibrium: false,
    });
    const { container } = render(<Banner />);
    expect(container.firstChild).toBeNull();
  });

  it('shows the equilibrium banner with a link to levers', () => {
    useStore.setState({ runStatus: 'active', agents: [], equilibrium: true });
    render(<Banner />);
    expect(screen.getByText(/No belief, power or worship change for 40 ticks/)).toBeInTheDocument();
    const link = screen.getByText('fate card');
    expect(useStore.getState().selection.view).toBe('map');
    link.click();
    expect(useStore.getState().selection.view).toBe('levers');
  });
});
