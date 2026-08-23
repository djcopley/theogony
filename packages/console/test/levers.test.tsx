import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { SimEvent, WorldState } from '@theogony/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FateCard } from '../src/data/api';
import type { InterveneResult } from '../src/data/api';

vi.mock('../src/data/interventions', () => ({
  interventions: { preview: vi.fn(), commit: vi.fn() },
}));
vi.mock('../src/data/api', () => ({
  api: { fateCards: vi.fn(() => Promise.resolve([])) },
}));

import { api } from '../src/data/api';
import { interventions } from '../src/data/interventions';
import {
  AdjustLever,
  FateLever,
  OracleLever,
  PetitionLever,
  PossessLever,
  RevealLever,
  WhisperLever,
} from '../src/views/levers/composer';
import { InterferenceLog, interferenceEvents } from '../src/views/levers/interference-log';

const RUN_ID = 'run_41';
const BRANCH = 'run_41-root';

function makeWorld(): WorldState {
  return {
    tick: 418,
    agents: {
      zeus: {
        id: 'zeus',
        name: 'Zeus',
        domain: 'sky',
        faction: 'olympus',
        location: 'olympus',
        power: 5,
        alive: true,
        modelTier: 'opus-4.6',
        tools: ['smite', 'swear-oath'],
      },
      poseidon: {
        id: 'poseidon',
        name: 'Poseidon',
        domain: 'sea',
        faction: 'sea',
        location: 'aegean',
        power: 4,
        alive: true,
        modelTier: 'sonnet-4.6',
        tools: ['travel'],
      },
      hermes: {
        id: 'hermes',
        name: 'Hermes',
        domain: 'messenger',
        faction: 'sea',
        location: 'aegean',
        power: 2,
        alive: true,
        modelTier: 'sonnet-4.6',
        tools: ['send-message'],
      },
    },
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
      aegean: {
        id: 'aegean',
        name: 'Aegean',
        connections: {},
        capacity: null,
        properties: {},
        population: 1000,
        worship: {},
      },
    },
    oaths: [],
    activeTriggers: [],
  };
}

function ev(overrides: Partial<SimEvent> & { tick: number; seq: number }): SimEvent {
  return {
    runId: RUN_ID,
    branchId: BRANCH,
    type: 'message.sent',
    actor: 'hermes',
    target: 'zeus',
    location: null,
    visibility: { kind: 'private', agents: ['zeus'] },
    payload: { from: 'hermes', to: 'zeus', body: 'a secret', provenance: 'genuine' },
    intervention: false,
    ...overrides,
  };
}

const okPreview: InterveneResult = { preview: true, events: [] };
const okCommit: InterveneResult = { preview: false, events: [] };

afterEach(() => {
  cleanup();
  vi.mocked(interventions.preview).mockReset();
  vi.mocked(interventions.commit).mockReset();
  vi.mocked(api.fateCards).mockReset();
});

describe('each lever hits its endpoint with the right payload shape', () => {
  it('whisper: commits {to, appearFrom, body}', async () => {
    vi.mocked(interventions.commit).mockResolvedValue(okCommit);
    const world = makeWorld();
    render(<WhisperLever world={world} runId={RUN_ID} />);

    fireEvent.change(screen.getByLabelText('recipient'), { target: { value: 'poseidon' } });
    fireEvent.change(screen.getByLabelText('appear from'), { target: { value: 'zeus' } });
    fireEvent.change(screen.getByLabelText('message'), { target: { value: 'The tide turns.' } });

    fireEvent.click(screen.getByText('arm'));
    fireEvent.click(screen.getByText('Commit'));

    await waitFor(() =>
      expect(interventions.commit).toHaveBeenCalledWith(RUN_ID, 'whisper', {
        to: 'poseidon',
        appearFrom: 'zeus',
        body: 'The tide turns.',
      }),
    );
  });

  it('petition: commits {god, location, text}', async () => {
    vi.mocked(interventions.commit).mockResolvedValue(okCommit);
    const world = makeWorld();
    render(<PetitionLever world={world} runId={RUN_ID} />);

    fireEvent.change(screen.getByLabelText('god'), { target: { value: 'poseidon' } });
    fireEvent.change(screen.getByLabelText('location'), { target: { value: 'aegean' } });
    fireEvent.change(screen.getByLabelText('prayer'), { target: { value: 'Save us.' } });

    fireEvent.click(screen.getByText('arm'));
    fireEvent.click(screen.getByText('Commit'));

    await waitFor(() =>
      expect(interventions.commit).toHaveBeenCalledWith(RUN_ID, 'petition', {
        god: 'poseidon',
        location: 'aegean',
        text: 'Save us.',
      }),
    );
  });

  it('reveal: commits {eventRef: {tick, seq}}', async () => {
    vi.mocked(interventions.commit).mockResolvedValue(okCommit);
    const world = makeWorld();
    const events = [ev({ tick: 410, seq: 2 })];
    render(<RevealLever world={world} runId={RUN_ID} events={events} />);

    fireEvent.change(screen.getByLabelText('event'), { target: { value: '410_2' } });
    fireEvent.click(screen.getByText('arm'));
    fireEvent.click(screen.getByText('Commit'));

    await waitFor(() =>
      expect(interventions.commit).toHaveBeenCalledWith(RUN_ID, 'reveal', {
        eventRef: { tick: 410, seq: 2 },
      }),
    );
  });

  it('possess: commits {agent, tool, args} using the static smite field map', async () => {
    vi.mocked(interventions.commit).mockResolvedValue(okCommit);
    const world = makeWorld();
    render(<PossessLever world={world} runId={RUN_ID} defaultAgent="zeus" />);

    fireEvent.change(screen.getByLabelText('tool'), { target: { value: 'smite' } });
    fireEvent.change(screen.getByLabelText('target'), { target: { value: 'poseidon' } });

    fireEvent.click(screen.getByText('arm'));
    fireEvent.click(screen.getByText('Commit'));

    await waitFor(() =>
      expect(interventions.commit).toHaveBeenCalledWith(RUN_ID, 'possess', {
        agent: 'zeus',
        tool: 'smite',
        args: { target: 'poseidon' },
      }),
    );
  });

  it('adjust: commits {agent, powerDelta} in power mode', async () => {
    vi.mocked(interventions.commit).mockResolvedValue(okCommit);
    const world = makeWorld();
    render(<AdjustLever world={world} runId={RUN_ID} />);

    fireEvent.change(screen.getByLabelText('agent'), { target: { value: 'poseidon' } });
    fireEvent.change(screen.getByLabelText('power delta'), { target: { value: '-2' } });

    fireEvent.click(screen.getByText('arm'));
    fireEvent.click(screen.getByText('Commit'));

    await waitFor(() =>
      expect(interventions.commit).toHaveBeenCalledWith(RUN_ID, 'adjust', {
        agent: 'poseidon',
        powerDelta: -2,
      }),
    );
  });

  it('oracle: commits {text, audience}', async () => {
    vi.mocked(interventions.preview).mockResolvedValue(okPreview);
    vi.mocked(interventions.commit).mockResolvedValue(okCommit);
    const world = makeWorld();
    render(<OracleLever world={world} runId={RUN_ID} text="Zeus falls silent." />);

    fireEvent.click(screen.getByText('Send prophecy to all agents'));
    await waitFor(() => expect(interventions.preview).toHaveBeenCalled());
    fireEvent.click(screen.getByText('Commit'));

    await waitFor(() =>
      expect(interventions.commit).toHaveBeenCalledWith(RUN_ID, 'oracle', {
        text: 'Zeus falls silent.',
        audience: 'all',
      }),
    );
  });

  it('fate: commits {card}', async () => {
    const cards: FateCard[] = [
      {
        id: 'famine-eleusis',
        name: 'Famine at Eleusis',
        description: 'the grain fails',
        affectedLocations: ['aegean'],
        deltas: { populationPct: -10 },
      },
    ];
    vi.mocked(api.fateCards).mockResolvedValue(cards);
    vi.mocked(interventions.preview).mockResolvedValue(okPreview);
    vi.mocked(interventions.commit).mockResolvedValue(okCommit);
    const world = makeWorld();
    render(<FateLever world={world} runId={RUN_ID} />);

    await waitFor(() => expect(screen.getByLabelText('fate card')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('fate card'), { target: { value: 'famine-eleusis' } });

    fireEvent.click(screen.getByText('Strike Famine at Eleusis'));
    await waitFor(() => expect(interventions.preview).toHaveBeenCalled());
    fireEvent.click(screen.getByText('Commit'));

    await waitFor(() =>
      expect(interventions.commit).toHaveBeenCalledWith(RUN_ID, 'fate', {
        card: 'famine-eleusis',
      }),
    );
  });
});

describe('preview round-trip', () => {
  it('oracle arm calls preview and renders recipients, without calling commit', async () => {
    vi.mocked(interventions.preview).mockResolvedValue(okPreview);
    const world = makeWorld();
    render(<OracleLever world={world} runId={RUN_ID} text="Zeus falls silent." />);

    fireEvent.click(screen.getByText('Send prophecy to all agents'));

    await waitFor(() => expect(interventions.preview).toHaveBeenCalledTimes(1));
    expect(interventions.preview).toHaveBeenCalledWith(RUN_ID, 'oracle', {
      text: 'Zeus falls silent.',
      audience: 'all',
    });
    await waitFor(() => expect(screen.getByText(/Recipients: all agents\./)).toBeInTheDocument());
    expect(interventions.commit).not.toHaveBeenCalled();
  });

  it('fate arm calls preview and renders affected regions, without calling commit', async () => {
    const cards: FateCard[] = [
      {
        id: 'famine-eleusis',
        name: 'Famine at Eleusis',
        description: 'the grain fails',
        affectedLocations: ['aegean'],
        deltas: {},
      },
    ];
    vi.mocked(api.fateCards).mockResolvedValue(cards);
    vi.mocked(interventions.preview).mockResolvedValue(okPreview);
    const world = makeWorld();
    render(<FateLever world={world} runId={RUN_ID} />);

    await waitFor(() => expect(screen.getByLabelText('fate card')).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('fate card'), { target: { value: 'famine-eleusis' } });
    fireEvent.click(screen.getByText('Strike Famine at Eleusis'));

    await waitFor(() => expect(interventions.preview).toHaveBeenCalledTimes(1));
    expect(interventions.preview).toHaveBeenCalledWith(RUN_ID, 'fate', { card: 'famine-eleusis' });
    await waitFor(() => expect(screen.getByText(/Affects: Aegean\./)).toBeInTheDocument());
    expect(interventions.commit).not.toHaveBeenCalled();
  });
});

describe('oracle audience chips are keyboard-operable', () => {
  it('toggling a chip with the keyboard switches the audience off "all" and updates the label', () => {
    const world = makeWorld();
    render(<OracleLever world={world} runId={RUN_ID} text="Zeus falls silent." />);

    expect(screen.getByText('Send prophecy to all agents')).toBeInTheDocument();

    const chip = screen.getByRole('button', { name: /Poseidon/ });
    fireEvent.keyDown(chip, { key: 'Enter' });

    expect(screen.getByText('Send prophecy to Poseidon')).toBeInTheDocument();
    expect(screen.queryByText('Send prophecy to all agents')).not.toBeInTheDocument();

    // Space toggles it back off.
    fireEvent.keyDown(chip, { key: ' ' });
    expect(screen.getByText('Send prophecy')).toBeInTheDocument();
  });
});

describe('possess consequence copy is panel-specific', () => {
  it('the main levers panel (no locked agent) omits "Irreversible."', () => {
    const world = makeWorld();
    render(<PossessLever world={world} runId={RUN_ID} />);
    fireEvent.change(screen.getByLabelText('agent'), { target: { value: 'zeus' } });
    fireEvent.change(screen.getByLabelText('tool'), { target: { value: 'smite' } });
    fireEvent.click(screen.getByText('arm'));
    expect(
      screen.getByText(
        "The console becomes Zeus's action composer for one tick. Every other agent still reads the action as Zeus's own.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Irreversible\./)).not.toBeInTheDocument();
  });

  it('the inspector rail (locked agent) keeps "Irreversible."', () => {
    const world = makeWorld();
    render(<PossessLever world={world} runId={RUN_ID} defaultAgent="zeus" />);
    fireEvent.change(screen.getByLabelText('tool'), { target: { value: 'smite' } });
    fireEvent.click(screen.getByText('arm'));
    expect(
      screen.getByText(
        "The console becomes Zeus's action composer for one tick. Every other agent still reads the action as Zeus's own. Irreversible.",
      ),
    ).toBeInTheDocument();
  });
});

describe('arm/cancel never fires a request', () => {
  it('petition: neither preview nor commit fires on arm, and cancel returns to idle', async () => {
    const world = makeWorld();
    render(<PetitionLever world={world} runId={RUN_ID} />);

    fireEvent.change(screen.getByLabelText('god'), { target: { value: 'poseidon' } });
    fireEvent.change(screen.getByLabelText('location'), { target: { value: 'aegean' } });
    fireEvent.change(screen.getByLabelText('prayer'), { target: { value: 'Save us.' } });

    fireEvent.click(screen.getByText('arm'));
    expect(interventions.preview).not.toHaveBeenCalled();
    expect(interventions.commit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Cancel'));
    expect(interventions.preview).not.toHaveBeenCalled();
    expect(interventions.commit).not.toHaveBeenCalled();
    expect(screen.getByText('arm')).toBeInTheDocument();
  });
});

describe('error path', () => {
  it('a failed commit drops back to armed with an inline error line', async () => {
    vi.mocked(interventions.commit).mockRejectedValue(new Error('run stalled: quota'));
    const world = makeWorld();
    render(<WhisperLever world={world} runId={RUN_ID} />);

    fireEvent.change(screen.getByLabelText('recipient'), { target: { value: 'poseidon' } });
    fireEvent.change(screen.getByLabelText('appear from'), { target: { value: 'zeus' } });
    fireEvent.change(screen.getByLabelText('message'), { target: { value: 'The tide turns.' } });
    fireEvent.click(screen.getByText('arm'));
    fireEvent.click(screen.getByText('Commit'));

    await waitFor(() => expect(screen.getByText('run stalled: quota')).toBeInTheDocument());
    expect(screen.getByText('armed')).toBeInTheDocument();
    expect(screen.queryByText('committed')).not.toBeInTheDocument();
  });
});

describe('interference log', () => {
  it('lists only intervention:true events, newest first', () => {
    const events: SimEvent[] = [
      ev({ tick: 400, seq: 0, intervention: true, type: 'message.sent', target: 'zeus' }),
      ev({ tick: 405, seq: 1, intervention: false, type: 'agent.moved' }),
      ev({ tick: 410, seq: 2, intervention: true, type: 'prophecy.spoken' }),
    ];
    render(<InterferenceLog events={events} />);
    const cards = screen.getAllByText(/^ev_\d+_\d+ · t\d+$/);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveTextContent('ev_410_2 · t410');
    expect(cards[1]).toHaveTextContent('ev_400_0 · t400');
  });

  it('interferenceEvents filters and sorts', () => {
    const events: SimEvent[] = [
      ev({ tick: 400, seq: 0, intervention: true }),
      ev({ tick: 405, seq: 1, intervention: false }),
    ];
    expect(interferenceEvents(events)).toHaveLength(1);
  });
});
