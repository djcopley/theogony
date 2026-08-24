import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AgentBadge,
  EventRow,
  GLYPH_PATHS,
  Glyph,
  InterventionControl,
  LocationNode,
  OUTCOME_STYLE,
  OutcomeChip,
  StatDelta,
  TrustEdge,
  powerLevel,
  thickness,
} from '../src/ds';

// jsdom's `environment` swaps out the global `URL`, so `new URL('../..', import.meta.url)` (the
// pattern the engine/server tests use in a real `node` environment) throws here — resolve from
// the repo root (vitest's cwd) instead.
const OLYMPUS_PATH = join(process.cwd(), 'scenarios', 'olympus.json');

afterEach(() => {
  cleanup();
});

describe('Glyph', () => {
  it('renders an inline svg for a known GLYPH_PATHS name', () => {
    const { container } = render(<Glyph name="lightning-trio" title="lightning" />);
    const svg = container.querySelector('svg');
    expect(svg).toBeInTheDocument();
    expect(svg).toHaveAttribute('viewBox', GLYPH_PATHS['lightning-trio']?.[0]);
  });

  it('renders a css-mask span for an unknown name or explicit src', () => {
    const { container } = render(<Glyph src="https://example.com/tool.svg" />);
    const span = container.querySelector('span');
    expect(container.querySelector('svg')).not.toBeInTheDocument();
    expect(span).toBeInTheDocument();
    expect(span?.style.maskImage).toContain('https://example.com/tool.svg');
  });

  it('falls back to a masked span for a name with no baked-in path', () => {
    const { container } = render(<Glyph name="not-a-real-glyph" />);
    expect(container.querySelector('svg')).not.toBeInTheDocument();
    expect(container.querySelector('span')).toBeInTheDocument();
  });
});

describe('AgentBadge', () => {
  it('encodes power as fill weight of the faction hue', () => {
    const { container } = render(
      <AgentBadge name="Zeus" faction="olympus" power={4} glyph="lightning-trio" />,
    );
    expect(container.innerHTML).toContain('var(--power-4)');
  });

  it('renders three sizes with the documented token box sizes', () => {
    const { container: inline } = render(<AgentBadge name="Zeus" size="inline" />);
    const { container: row } = render(<AgentBadge name="Zeus" size="row" />);
    const { container: token } = render(<AgentBadge name="Zeus" size="token" />);
    expect(inline.innerHTML).toContain('var(--token-inline)');
    expect(row.innerHTML).toContain('var(--token-row)');
    expect(token.innerHTML).toContain('var(--token-map)');
  });

  it('forces power-1 fill and the none hue when inactive', () => {
    const { container } = render(<AgentBadge name="Ares" faction="olympus" power={5} inactive />);
    expect(container.innerHTML).toContain('var(--power-1)');
    expect(container.innerHTML).toContain('var(--f-none)');
  });

  it('applies the selected outline', () => {
    const { container } = render(<AgentBadge name="Zeus" faction="olympus" selected />);
    expect(container.innerHTML).toContain('var(--surface-selected)');
  });

  it('shows a count badge when count is provided', () => {
    render(<AgentBadge name="Thebes" count={3} />);
    expect(screen.getByText('3')).toBeInTheDocument();
  });

  it('is keyboard-operable when interactive: Enter and Space both fire onClick', () => {
    const onClick = vi.fn();
    render(<AgentBadge name="Zeus" faction="olympus" onClick={onClick} />);
    const badge = screen.getByRole('button', { name: /Zeus/ });
    fireEvent.keyDown(badge, { key: 'Enter' });
    fireEvent.keyDown(badge, { key: ' ' });
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('ignores unrelated keys and does nothing when not interactive', () => {
    const onClick = vi.fn();
    render(<AgentBadge name="Zeus" faction="olympus" onClick={onClick} />);
    const badge = screen.getByRole('button', { name: /Zeus/ });
    fireEvent.keyDown(badge, { key: 'a' });
    expect(onClick).not.toHaveBeenCalled();

    const { container } = render(<AgentBadge name="Hera" faction="olympus" />);
    // No role="button" without onClick — nothing to keyboard-activate.
    expect(container.querySelector('[role="button"]')).not.toBeInTheDocument();
  });
});

describe('StatDelta', () => {
  it('shows an up triangle and a plus-prefixed, en-dash-free magnitude for a positive delta', () => {
    render(<StatDelta label="POWER" value={82} delta={4} />);
    expect(screen.getByText('▲')).toBeInTheDocument();
    expect(screen.getByText('+4')).toBeInTheDocument();
  });

  it('shows a down triangle and an en-dash minus for a negative delta', () => {
    render(<StatDelta label="POWER" value={82} delta={-4} />);
    expect(screen.getByText('▼')).toBeInTheDocument();
    expect(screen.getByText('−4')).toBeInTheDocument();
  });

  it('hides the delta line when delta is 0 and showZero is false', () => {
    render(<StatDelta label="POWER" value={82} delta={0} />);
    expect(screen.queryByText('·')).not.toBeInTheDocument();
  });

  it('shows a middle dot and 0 when delta is 0 and showZero is true', () => {
    render(<StatDelta label="POWER" value={82} delta={0} showZero />);
    expect(screen.getByText('·')).toBeInTheDocument();
    expect(screen.getByText('0')).toBeInTheDocument();
  });
});

describe('OutcomeChip', () => {
  it.each(['upheld', 'pending', 'conflict', 'violation', 'neutral'] as const)(
    'renders the %s outcome',
    (outcome) => {
      const label = outcome === 'neutral' ? '—' : outcome;
      render(<OutcomeChip outcome={outcome} />);
      expect(screen.getByText(label)).toBeInTheDocument();
      cleanup();
    },
  );
});

describe('EventRow', () => {
  it('colors the left edge bar by outcome', () => {
    const { container: upheld } = render(<EventRow verb="acts" outcome="upheld" />);
    const upheldBar = upheld.firstElementChild?.firstElementChild as HTMLElement;
    expect(upheldBar.style.background).toBe(OUTCOME_STYLE.upheld.bar);
    cleanup();

    const { container: conflict } = render(<EventRow verb="acts" outcome="conflict" />);
    const conflictBar = conflict.firstElementChild?.firstElementChild as HTMLElement;
    expect(conflictBar.style.background).toBe(OUTCOME_STYLE.conflict.bar);
  });

  it('interference forces the bar amber regardless of outcome, and still renders the outcome chip', () => {
    render(<EventRow verb="acts" outcome="upheld" interference eventId="ev_1_0" />);
    const bar = screen.getByText('acts').closest('[role]')?.firstElementChild as HTMLElement;
    expect(bar.style.background).toBe('var(--pending)');
    expect(screen.getByText('operator')).toBeInTheDocument();
    expect(screen.getByText('upheld')).toBeInTheDocument();
  });

  it('defaults interference to false, leaving the outcome-driven bar untouched', () => {
    render(<EventRow verb="acts" outcome="conflict" />);
    const bar = screen.getByText('acts').closest('[role]')?.firstElementChild as HTMLElement;
    expect(bar.style.background).toBe(OUTCOME_STYLE.conflict.bar);
    expect(screen.queryByText('operator')).not.toBeInTheDocument();
  });
});

describe('LocationNode', () => {
  const many = Array.from({ length: 7 }, (_, i) => ({ name: `Agent ${i}` }));

  it('drops to icon-only tokens plus a +N counter when crowded and collapsed', () => {
    render(<LocationNode name="Aegean" occupants={many} />);
    expect(screen.getByText('+2')).toBeInTheDocument();
  });

  it('shows the full roster with no +N counter when expanded', () => {
    render(<LocationNode name="Aegean" occupants={many} expanded onToggle={() => {}} />);
    expect(screen.queryByText('+2')).not.toBeInTheDocument();
    expect(screen.getByText('Agent 0')).toBeInTheDocument();
  });

  it('does not crowd at or under the limit', () => {
    const five = many.slice(0, 5);
    render(<LocationNode name="Thebes" occupants={five} />);
    expect(screen.queryByText(/^\+\d/)).not.toBeInTheDocument();
  });
});

describe('TrustEdge', () => {
  it('computes stroke width as 1 + round(clamp01(strength) * 5)', () => {
    expect(thickness(0)).toBe(1);
    expect(thickness(0.5)).toBe(4);
    expect(thickness(1)).toBe(6);
    expect(thickness(-1)).toBe(1);
    expect(thickness(2)).toBe(6);
  });

  it('renders a row variant with from/to badges and a kind label', () => {
    render(
      <TrustEdge
        from={{ name: 'Zeus' }}
        to={{ name: 'Poseidon' }}
        kind="enmity"
        strength={0.8}
        variant="row"
      />,
    );
    expect(screen.getByText('Zeus')).toBeInTheDocument();
    expect(screen.getByText('Poseidon')).toBeInTheDocument();
    expect(screen.getByText('enmity')).toBeInTheDocument();
  });

  it('renders a bare svg line for the map variant', () => {
    const { container } = render(
      <svg aria-hidden="true">
        <TrustEdge variant="map" x1={0} y1={0} x2={50} y2={50} strength={0.5} />
      </svg>,
    );
    const line = container.querySelector('line');
    expect(line).toBeInTheDocument();
    expect(line).toHaveAttribute('stroke-width', '4');
  });
});

describe('InterventionControl', () => {
  it('walks idle -> armed -> committing -> committed', () => {
    const onArm = vi.fn();
    const { rerender } = render(
      <InterventionControl label="Whisper to Poseidon" state="idle" onArm={onArm} />,
    );
    expect(screen.getByText('arm')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button'));
    expect(onArm).toHaveBeenCalled();

    rerender(
      <InterventionControl
        label="Whisper to Poseidon"
        state="armed"
        cost={[{ label: 'divergence', value: '+1' }]}
        consequence="Poseidon reads a forged message."
      />,
    );
    expect(screen.getByText('armed')).toBeInTheDocument();
    expect(screen.getByText('Commit')).toBeInTheDocument();
    expect(screen.getByText('Poseidon reads a forged message.')).toBeInTheDocument();

    rerender(<InterventionControl label="Whisper to Poseidon" state="committing" />);
    expect(screen.getByText('committing…')).toBeInTheDocument();

    rerender(<InterventionControl label="Whisper to Poseidon" state="committed" />);
    expect(screen.getByText('committed')).toBeInTheDocument();
  });

  it('shows blocked state with a reason line', () => {
    render(
      <InterventionControl
        label="Rewind replay"
        state="blocked"
        blockedReason="Replay is read-only while the simulation is running."
      />,
    );
    expect(screen.getByText('blocked')).toBeInTheDocument();
    expect(
      screen.getByText('Replay is read-only while the simulation is running.'),
    ).toBeInTheDocument();
  });
});

describe('powerLevel', () => {
  it('maps the raw power currency down to a 0-5 badge level (round(power/4), clamped)', () => {
    expect(powerLevel(0)).toBe(0);
    expect(powerLevel(8)).toBe(2);
    expect(powerLevel(13)).toBe(3);
    expect(powerLevel(14)).toBe(4);
    expect(powerLevel(16)).toBe(4);
    expect(powerLevel(100)).toBe(5); // clamped, not 25 — the design's meter only has 5 cells
  });
});

describe('olympus.json tier assignment', () => {
  it('grants modelTier "best" to exactly the gods whose powerLevel is >= 4', () => {
    const scenario = JSON.parse(readFileSync(OLYMPUS_PATH, 'utf-8')) as {
      agents: { name: string; startingPower: number; modelTier: string }[];
    };
    for (const persona of scenario.agents) {
      const expectedTier = powerLevel(persona.startingPower) >= 4 ? 'best' : 'standard';
      expect(
        persona.modelTier,
        `${persona.name}: power ${persona.startingPower} -> level ${powerLevel(persona.startingPower)}, expected modelTier '${expectedTier}'`,
      ).toBe(expectedTier);
    }
    // Sanity check the scenario actually exercises both tiers.
    expect(scenario.agents.some((p) => p.modelTier === 'best')).toBe(true);
    expect(scenario.agents.some((p) => p.modelTier === 'standard')).toBe(true);
  });
});
