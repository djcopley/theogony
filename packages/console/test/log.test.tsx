import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { SimEvent, WorldState } from '@theogony/core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Projections } from '../src/data/projections';
import { useStore } from '../src/data/store';
import { LogView } from '../src/views/log';

vi.mock('../src/data/projections', () => ({
  computeProjections: vi.fn(),
}));

// jsdom never lays anything out, so `offsetHeight`/`offsetWidth` are always 0 — @tanstack/
// react-virtual's `observeElementRect` measures the real scroll element synchronously on mount
// and that 0 clobbers the `initialRect` fallback the view passes. Stub a real-looking viewport
// so the virtualizer computes a non-empty visible range, same workaround the library's own docs
// recommend for jsdom.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    value: 600,
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    value: 1200,
  });
});

import { computeProjections } from '../src/data/projections';

const RUN_ID = 'run_41';
const BRANCH = 'run_41-root';

function agent(id: string, name: string): WorldState['agents'][string] {
  return {
    id,
    name,
    domain: 'test',
    faction: 'olympus',
    location: 'olympus',
    power: 3,
    alive: true,
    modelTier: 'opus-4.6',
    tools: [],
  };
}

const WORLD: WorldState = {
  tick: 100,
  agents: {
    zeus: agent('zeus', 'Zeus'),
    hera: agent('hera', 'Hera'),
  },
  locations: {},
  oaths: [],
  activeTriggers: [],
};

const PROJ: Projections = {
  world: WORLD,
  beliefs: {},
  trust: {},
  worship: { byRegion: {}, total: {} },
  divergence: { perAgent: {}, total: 0 },
};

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

afterEach(() => {
  cleanup();
  useStore.getState().reset();
  vi.mocked(computeProjections).mockReset();
});

beforeEach(() => {
  vi.mocked(computeProjections).mockReturnValue(PROJ);
  useStore.setState({
    // biome-ignore lint/suspicious/noExplicitAny: minimal Scenario stub for log tests
    scenario: {} as any,
    branch: BRANCH,
    tick: 100,
    liveTick: 100,
    events: [],
  });
});

describe('virtualization', () => {
  it('mounts only a window of rows for a 5k+ event branch', () => {
    const events: SimEvent[] = [];
    for (let i = 0; i < 6000; i++) {
      events.push(
        makeEvent({ tick: i, seq: 0, type: 'agent.moved', actor: 'zeus', payload: { to: 'war' } }),
      );
    }
    useStore.setState({ tick: 6000, liveTick: 6000, events });
    const { container } = render(<LogView />);
    const rendered = container.querySelectorAll('[data-index]');
    expect(rendered.length).toBeGreaterThan(0);
    expect(rendered.length).toBeLessThan(200);
  });
});

describe('outcome mapping', () => {
  const cases: [Partial<SimEvent>, string][] = [
    [{ type: 'action.resolved', payload: { outcome: 'ok', tool: 't' } }, 'upheld'],
    [{ type: 'action.resolved', payload: { outcome: 'failed', tool: 't' } }, 'conflict'],
    [{ type: 'action.declared', payload: { tool: 't' } }, 'pending'],
    [{ type: 'oath.broken', target: 'oath_1' }, 'violation'],
    [{ type: 'agent.moved', actor: 'zeus', payload: { to: 'war' } }, '—'],
  ];

  it.each(cases)('maps %o to outcome chip %s', (overrides, label) => {
    useStore.setState({ events: [makeEvent({ tick: 1, seq: 0, ...overrides })] });
    render(<LogView />);
    const chip = screen.getAllByText(label).find((el) => el.tagName === 'SPAN');
    expect(chip).toBeInTheDocument();
  });
});

describe('verb map', () => {
  const cases: [string, string][] = [
    ['action.declared', 'declares'],
    ['agent.moved', 'moves'],
    ['oath.sworn', 'swears'],
    ['oath.broken', 'breaks oath'],
    ['agent.died', 'dies'],
  ];

  it.each(cases)('renders %s as %s', (type, verb) => {
    useStore.setState({
      events: [makeEvent({ tick: 1, seq: 0, type, actor: 'zeus', payload: {} })],
    });
    render(<LogView />);
    expect(screen.getByText(verb)).toBeInTheDocument();
  });

  it('falls back to the raw type in mono for an unmapped event', () => {
    useStore.setState({
      events: [makeEvent({ tick: 1, seq: 0, type: 'belief.set', actor: 'zeus' })],
    });
    render(<LogView />);
    expect(screen.getByText('belief.set')).toBeInTheDocument();
  });
});

describe('interference treatment', () => {
  it('gives intervention events an amber edge and an operator tag', () => {
    useStore.setState({
      events: [
        makeEvent({
          tick: 1,
          seq: 0,
          type: 'message.sent',
          actor: 'zeus',
          intervention: true,
          payload: { to: 'hera' },
        }),
      ],
    });
    render(<LogView />);
    expect(screen.getByText('operator')).toBeInTheDocument();
    expect(screen.getByText('ev_1_0')).toBeInTheDocument();
  });

  it('interference-only filter hides ordinary events', () => {
    useStore.setState({
      events: [
        makeEvent({ tick: 1, seq: 0, type: 'agent.moved', actor: 'zeus', payload: { to: 'war' } }),
        makeEvent({
          tick: 1,
          seq: 1,
          type: 'message.sent',
          actor: 'hera',
          intervention: true,
          payload: { to: 'zeus' },
        }),
      ],
    });
    render(<LogView />);
    expect(screen.getByText('ev_1_0')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'interference' }));
    expect(screen.queryByText('ev_1_0')).not.toBeInTheDocument();
    expect(screen.getByText('ev_1_1')).toBeInTheDocument();
  });
});

describe('housekeeping filter', () => {
  it('excludes tick.phase and agent.selected by default, revealed by the toggle', () => {
    useStore.setState({
      events: [
        makeEvent({ tick: 1, seq: 0, type: 'tick.phase', visibility: { kind: 'hidden' } }),
        makeEvent({ tick: 1, seq: 1, type: 'agent.moved', actor: 'zeus', payload: { to: 'war' } }),
      ],
    });
    render(<LogView />);
    expect(screen.queryByText('ev_1_0')).not.toBeInTheDocument();
    expect(screen.getByText('ev_1_1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'housekeeping' }));
    expect(screen.getByText('ev_1_0')).toBeInTheDocument();
  });

  it('shows other hidden events by default (not gated behind housekeeping)', () => {
    useStore.setState({
      events: [
        makeEvent({
          tick: 1,
          seq: 0,
          type: 'belief.set',
          actor: 'zeus',
          visibility: { kind: 'hidden' },
        }),
      ],
    });
    render(<LogView />);
    expect(screen.getByText('ev_1_0')).toBeInTheDocument();
  });
});

describe('show filters', () => {
  it('narrows to failed, oaths and messages, and counts what it kept', () => {
    useStore.setState({
      events: [
        makeEvent({ tick: 1, seq: 0, type: 'agent.moved', actor: 'zeus', payload: { to: 'war' } }),
        makeEvent({
          tick: 1,
          seq: 1,
          type: 'action.resolved',
          actor: 'zeus',
          payload: { tool: 't', declaredSeq: 9, outcome: 'failed' },
        }),
        makeEvent({ tick: 1, seq: 2, type: 'oath.sworn', actor: 'zeus', target: 'oath_1' }),
        makeEvent({
          tick: 1,
          seq: 3,
          type: 'message.sent',
          actor: 'hera',
          payload: { to: 'zeus', from: 'hera', body: 'hi', provenance: 'genuine' },
        }),
      ],
    });
    render(<LogView />);
    expect(screen.getByText('4 of 4 events')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'failed' }));
    expect(screen.getByText('ev_1_1')).toBeInTheDocument();
    expect(screen.queryByText('ev_1_0')).not.toBeInTheDocument();
    expect(screen.getByText('1 of 4 events')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'oaths' }));
    expect(screen.getByText('ev_1_2')).toBeInTheDocument();
    expect(screen.queryByText('ev_1_1')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'messages' }));
    expect(screen.getByText('ev_1_3')).toBeInTheDocument();
    expect(screen.queryByText('ev_1_2')).not.toBeInTheDocument();
  });

  it('says so when a filter matches nothing', () => {
    useStore.setState({
      events: [
        makeEvent({ tick: 1, seq: 0, type: 'agent.moved', actor: 'zeus', payload: { to: 'war' } }),
      ],
    });
    render(<LogView />);
    fireEvent.click(screen.getByRole('button', { name: 'interference' }));
    expect(screen.getByText('No event matches this filter in this run.')).toBeInTheDocument();
  });

  it('selects the clicked row and opens its record', () => {
    useStore.setState({
      events: [
        makeEvent({ tick: 1, seq: 0, type: 'agent.moved', actor: 'zeus', payload: { to: 'war' } }),
      ],
    });
    render(<LogView />);
    fireEvent.click(screen.getByText('ev_1_0'));
    expect(useStore.getState().logSelection).toBe('event:ev_1_0');
    expect(useStore.getState().detail).toEqual(['event:ev_1_0']);
  });
});

describe('auto-follow', () => {
  it('stops following once the operator scrubs away from the live tick', () => {
    useStore.setState({
      liveTick: 100,
      tick: 100,
      events: [
        makeEvent({ tick: 1, seq: 0, type: 'agent.moved', actor: 'zeus', payload: { to: 'war' } }),
      ],
    });
    render(<LogView />);
    expect(screen.queryByText('resume following')).not.toBeInTheDocument();
    act(() => {
      useStore.setState({ tick: 50 });
    });
    expect(screen.getByText('resume following')).toBeInTheDocument();
  });
});
