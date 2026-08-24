import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { SimEvent } from '@theogony/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NarrationRow } from '../src/data/api';
import { useStore } from '../src/data/store';
import { MythView } from '../src/views/myth';

vi.mock('../src/data/api', () => ({
  api: { narration: vi.fn(() => Promise.resolve([])) },
}));

import { api } from '../src/data/api';

const RUN_ID = 'run_41';
const BRANCH = 'run_41-root';

function ev(overrides: Partial<SimEvent> & { tick: number; seq: number }): SimEvent {
  return {
    runId: RUN_ID,
    branchId: BRANCH,
    type: 'agent.moved',
    actor: 'zeus',
    target: 'olympus',
    location: null,
    visibility: { kind: 'public' },
    payload: { to: 'olympus' },
    intervention: false,
    ...overrides,
  };
}

const ROWS: NarrationRow[] = [
  {
    tick: 418,
    title: 'The Strait Is Closed',
    prose: 'Poseidon shut the strait, and none who sailed that day forgot it.',
    eventSeqs: [0, 1],
  },
];

afterEach(() => {
  cleanup();
  useStore.getState().reset();
  vi.mocked(api.narration).mockReset();
});

function setup(events: SimEvent[] = []) {
  useStore.setState({
    runId: RUN_ID,
    branch: BRANCH,
    tick: 418,
    liveTick: 418,
    events,
    prefs: { theme: 'dark', density: 'compact', motion: 'motion' },
    selection: { view: 'myth', agent: null, place: null, tab: null, level: 'list' },
  });
}

describe('myth feed', () => {
  it('forces comfortable density regardless of the global preference', async () => {
    vi.mocked(api.narration).mockResolvedValue(ROWS);
    setup();
    render(<MythView />);
    await waitFor(() => expect(screen.getByText('The Strait Is Closed')).toBeInTheDocument());
    const container = screen.getByText('myth feed').closest('[data-density]');
    expect(container).toHaveAttribute('data-density', 'comfortable');
  });

  it('renders each entry serif: h2 title and p body, plus a tick-link and event-id footer', async () => {
    vi.mocked(api.narration).mockResolvedValue(ROWS);
    setup();
    render(<MythView />);
    await waitFor(() => expect(screen.getByText('The Strait Is Closed')).toBeInTheDocument());

    const title = screen.getByText('The Strait Is Closed');
    expect(title.tagName).toBe('H2');
    expect(title).toHaveClass('t-myth-title');

    const body = screen.getByText(/Poseidon shut the strait/);
    expect(body.tagName).toBe('P');
    expect(body).toHaveClass('t-myth');

    expect(screen.getByText('t418')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ev_418_0' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ev_418_1' })).toBeInTheDocument();
  });

  it('clicking the tick link scrubs to that tick and routes to the map view', async () => {
    vi.mocked(api.narration).mockResolvedValue(ROWS);
    setup();
    render(<MythView />);
    await waitFor(() => expect(screen.getByText('t418')).toBeInTheDocument());
    fireEvent.click(screen.getByText('t418'));
    expect(useStore.getState().selection.view).toBe('map');
    expect(useStore.getState().tick).toBe(418);
  });

  it('raw-log toggle derives lines from the actual event log, not a hand-authored dataset', async () => {
    vi.mocked(api.narration).mockResolvedValue(ROWS);
    const events = [
      ev({ tick: 418, seq: 0, type: 'agent.moved', actor: 'poseidon', target: 'aegean' }),
      ev({ tick: 418, seq: 1, type: 'tick.phase', actor: null }), // housekeeping: excluded
      ev({ tick: 400, seq: 0, type: 'agent.moved', actor: 'zeus', target: 'olympus' }), // other tick: excluded
    ];
    setup(events);
    render(<MythView />);
    await waitFor(() => expect(screen.getByText('The Strait Is Closed')).toBeInTheDocument());

    expect(screen.queryByText(/^t418 poseidon moves aegean/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('raw log hidden'));
    expect(screen.getByText('raw log shown')).toBeInTheDocument();

    expect(screen.getByText('t418 poseidon moves aegean ev_418_0')).toBeInTheDocument();
    // housekeeping and other-tick events never appear as raw lines.
    expect(screen.queryByText(/tick.phase/)).not.toBeInTheDocument();
    expect(screen.queryByText(/t400/)).not.toBeInTheDocument();
  });

  it('shows the muted empty state when the narrator has not spoken yet', async () => {
    vi.mocked(api.narration).mockResolvedValue([]);
    setup();
    render(<MythView />);
    await waitFor(() =>
      expect(screen.getByText('the narrator has not spoken yet')).toBeInTheDocument(),
    );
  });
});
