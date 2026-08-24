import type { AgentId, Scenario, SimEvent, WorldState } from '@theogony/core';
import { useEffect, useRef, useState } from 'react';
import type { Prefs } from '../../data/store';
import type { AgentBadgeProps, Faction } from '../../ds';
import { AgentBadge, DEITY_GLYPHS, LocationNode, powerLevel } from '../../ds';
import { locationFaction } from './derive';
import type { Intent } from './intent-arrows';
import { IntentArrows } from './intent-arrows';
import { locationGlyph } from './location-glyph';
import { type DensityPlace, MortalDensity } from './mortal-density';

/* The map plate — grid-textured surface, per design-notes §2.1/§6. */

export interface Point {
  x: number;
  y: number;
}

/** Positions every location in `locations` by its scenario `x`/`y` (percent), falling back to an
 * even spread on a circle (centered 50/50, radius 35) for any location missing them, so a
 * scenario with no layout coordinates at all still renders a sane map. */
export function locationPositions(
  locations: Record<string, { x?: number | undefined; y?: number | undefined }>,
): Record<string, Point> {
  const ids = Object.keys(locations).sort();
  const positioned: Record<string, Point> = {};
  const missing: string[] = [];

  for (const id of ids) {
    const loc = locations[id];
    if (typeof loc?.x === 'number' && typeof loc?.y === 'number') {
      positioned[id] = { x: loc.x, y: loc.y };
    } else {
      missing.push(id);
    }
  }

  const n = missing.length;
  missing.forEach((id, i) => {
    const angle = (2 * Math.PI * i) / n - Math.PI / 2;
    positioned[id] = { x: 50 + 35 * Math.cos(angle), y: 50 + 35 * Math.sin(angle) };
  });

  return positioned;
}

/** Travel token transition duration: connection cost x 320ms (`--dur-move`'s base unit),
 * capped at 1200ms; `motion === 'instant'` collapses it to 0, honouring the console's motion
 * preference the same way every other transition on the map does. */
export function travelDurationMs(cost: number, motion: Prefs['motion'] = 'motion'): number {
  if (motion === 'instant') {
    return 0;
  }
  return Math.min(1200, Math.max(0, cost) * 320);
}

interface TravelingTokenState {
  id: string;
  badge: AgentBadgeProps;
  from: Point;
  to: Point;
  durationMs: number;
  arrived: boolean;
}

export function TravelingToken({
  badge,
  from,
  to,
  durationMs,
  arrived,
}: Omit<TravelingTokenState, 'id'>) {
  const pos = arrived ? to : from;
  return (
    <div
      data-testid="traveling-token"
      style={{
        position: 'absolute',
        left: `${pos.x}%`,
        top: `${pos.y}%`,
        transform: 'translate(-50%, -50%)',
        transition: `left ${durationMs}ms var(--ease-move), top ${durationMs}ms var(--ease-move)`,
        pointerEvents: 'none',
        zIndex: 5,
      }}
    >
      <AgentBadge {...badge} size="token" />
    </div>
  );
}

function agentBadgeProps(
  agentId: AgentId,
  world: WorldState,
): AgentBadgeProps & { agentId: AgentId } {
  const agent = world.agents[agentId];
  const glyph = DEITY_GLYPHS[agentId]?.glyph;
  return {
    agentId,
    name: agent?.name ?? agentId,
    faction: (agent?.faction ?? 'none') as Faction,
    power: powerLevel(agent?.power ?? 0),
    inactive: agent ? !agent.alive : false,
    ...(agent?.domain ? { domain: agent.domain } : {}),
    ...(glyph ? { glyph } : {}),
  };
}

const GRID_BG = {
  backgroundImage:
    'linear-gradient(to right, var(--map-grid) 1px, transparent 1px), linear-gradient(to bottom, var(--map-grid) 1px, transparent 1px)',
  backgroundSize: '48px 48px',
};

export interface PlateProps {
  scenario: Scenario;
  world: WorldState;
  events: SimEvent[];
  intents: Intent[];
  positions: Record<string, Point>;
  expanded: Record<string, boolean>;
  onSelectPlace: (id: string) => void;
  onClearSelection: () => void;
  onSelectAgent: (agentId: AgentId) => void;
  selectedPlace: string | null;
  showIntentOverlay: boolean;
  showMortalDensity: boolean;
  onToggleIntentOverlay: () => void;
  onToggleMortalDensity: () => void;
  pastTick: boolean;
  tick: number;
  liveTick: number;
  motion: Prefs['motion'];
}

export function Plate({
  scenario,
  world,
  events,
  intents,
  positions,
  expanded,
  onSelectPlace,
  onClearSelection,
  onSelectAgent,
  selectedPlace,
  showIntentOverlay,
  showMortalDensity,
  onToggleIntentOverlay,
  onToggleMortalDensity,
  pastTick,
  tick,
  liveTick,
  motion,
}: PlateProps) {
  const [tokens, setTokens] = useState<TravelingTokenState[]>([]);
  const prevEventsRef = useRef<SimEvent[]>(events);

  // Travel animation: a fresh `agent.moved` at the live tick edge spawns a transient traveling
  // token layered over the (already-updated) static occupant stacks; it fades itself out after
  // its transition duration. Only fires while viewing the live tick — scrubbing to a past tick
  // must never replay an old move.
  useEffect(() => {
    if (tick !== liveTick) {
      prevEventsRef.current = events;
      return;
    }
    if (events === prevEventsRef.current) {
      return;
    }
    const prevLen = prevEventsRef.current.length;
    const additions = events
      .slice(prevLen)
      .filter((e) => e.type === 'agent.moved' && e.tick === liveTick && e.actor)
      .map((ev): TravelingTokenState | null => {
        const actor = ev.actor as AgentId;
        const payload = ev.payload as { from?: unknown; to?: unknown };
        const from = typeof payload.from === 'string' ? positions[payload.from] : undefined;
        const to = typeof payload.to === 'string' ? positions[payload.to] : undefined;
        if (!from || !to) {
          return null;
        }
        const cost =
          typeof payload.from === 'string'
            ? (world.locations[payload.from]?.connections[payload.to as string] ?? 1)
            : 1;
        return {
          id: `${ev.tick}_${ev.seq}_${actor}`,
          badge: agentBadgeProps(actor, world),
          from,
          to,
          durationMs: travelDurationMs(cost, motion),
          arrived: false,
        };
      })
      .filter((t): t is TravelingTokenState => t !== null);

    prevEventsRef.current = events;
    if (additions.length === 0) {
      return;
    }
    setTokens((t) => [...t, ...additions]);
    const raf = requestAnimationFrame(() => {
      setTokens((t) =>
        t.map((tok) => (additions.some((a) => a.id === tok.id) ? { ...tok, arrived: true } : tok)),
      );
    });
    const timers = additions.map((a) =>
      setTimeout(() => {
        setTokens((t) => t.filter((tok) => tok.id !== a.id));
      }, a.durationMs + 400),
    );
    return () => {
      cancelAnimationFrame(raf);
      timers.forEach(clearTimeout);
    };
  }, [events, tick, liveTick, positions, world, motion]);

  const densityPlaces: DensityPlace[] = Object.keys(scenario.locations)
    .sort()
    .map((id) => ({
      id,
      x: positions[id]?.x ?? 50,
      y: positions[id]?.y ?? 50,
      population: world.locations[id]?.population ?? 0,
    }));

  const occupantsByLocation: Record<string, (AgentBadgeProps & { agentId: AgentId })[]> = {};
  for (const id of Object.keys(world.agents).sort()) {
    const agent = world.agents[id];
    if (!agent || !agent.alive) {
      continue;
    }
    if (!occupantsByLocation[agent.location]) {
      occupantsByLocation[agent.location] = [];
    }
    occupantsByLocation[agent.location]?.push(agentBadgeProps(id, world));
  }

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the plate background click-to-clear is a pointer-only map affordance (design-notes §2.1's `clearExpanded`), with no keyboard equivalent, matching the design fixture.
    <div
      data-testid="map-plate"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClearSelection();
        }
      }}
      style={{
        position: 'relative',
        flex: 1,
        overflow: 'hidden',
        background: 'var(--map-bg)',
        ...GRID_BG,
      }}
    >
      <MortalDensity places={densityPlaces} show={showMortalDensity} />
      <IntentArrows
        intents={intents}
        positions={positions}
        show={showIntentOverlay}
        pastTick={pastTick}
      />

      {tokens.map((tok) => (
        <TravelingToken
          key={tok.id}
          badge={tok.badge}
          from={tok.from}
          to={tok.to}
          durationMs={tok.durationMs}
          arrived={tok.arrived}
        />
      ))}

      {Object.keys(scenario.locations)
        .sort()
        .map((id) => {
          const loc = scenario.locations[id];
          const pos = positions[id];
          if (!loc || !pos) {
            return null;
          }
          const occupants = occupantsByLocation[id] ?? [];
          const dominant = locationFaction(id, world);
          return (
            <LocationNode
              key={id}
              style={{
                position: 'absolute',
                left: `${pos.x}%`,
                top: `${pos.y}%`,
                transform: 'translate(-50%, -50%)',
              }}
              name={loc.name}
              glyph={locationGlyph(id)}
              faction={dominant}
              occupants={occupants}
              expanded={!!expanded[id]}
              selected={selectedPlace === id}
              onToggle={() => onSelectPlace(id)}
              onSelectAgent={(o) =>
                onSelectAgent((o as AgentBadgeProps & { agentId: AgentId }).agentId)
              }
            />
          );
        })}

      <Legend
        showIntentOverlay={showIntentOverlay}
        showMortalDensity={showMortalDensity}
        onToggleIntentOverlay={onToggleIntentOverlay}
        onToggleMortalDensity={onToggleMortalDensity}
      />
    </div>
  );
}

function Legend({
  showIntentOverlay,
  showMortalDensity,
  onToggleIntentOverlay,
  onToggleMortalDensity,
}: {
  showIntentOverlay: boolean;
  showMortalDensity: boolean;
  onToggleIntentOverlay: () => void;
  onToggleMortalDensity: () => void;
}) {
  const swatchRow = (
    label: string,
    color: string,
    dashed: boolean,
    active: boolean,
    onClick: () => void,
  ) => (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 'var(--s-2)',
        background: 'none',
        border: 0,
        padding: 0,
        cursor: 'pointer',
        opacity: active ? 1 : 0.45,
        color: 'var(--text-muted)',
        font: 'var(--w-regular) var(--size-data-s) / var(--lh-data-s) var(--font-sans)',
      }}
    >
      <svg width="18" height="8" aria-hidden="true">
        <line
          x1="1"
          y1="4"
          x2="17"
          y2="4"
          stroke={color}
          strokeWidth={1.5}
          strokeDasharray={dashed ? '3 2' : undefined}
        />
      </svg>
      {label}
    </button>
  );

  return (
    <div
      style={{
        position: 'absolute',
        top: 'var(--s-5)',
        left: 'var(--s-5)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--s-2)',
        padding: 'var(--s-3)',
        borderRadius: 'var(--r-2)',
        background: 'color-mix(in oklab, var(--surface-panel) 88%, transparent)',
        border: 'var(--line-1) solid var(--border-hair)',
      }}
    >
      <span className="pn-label">intent overlay</span>
      {swatchRow('declared', 'var(--pending)', true, showIntentOverlay, onToggleIntentOverlay)}
      {swatchRow('resolved', 'var(--upheld)', false, showIntentOverlay, onToggleIntentOverlay)}
      {swatchRow('failed', 'var(--conflict)', false, showIntentOverlay, onToggleIntentOverlay)}
      <button
        type="button"
        onClick={onToggleMortalDensity}
        aria-pressed={showMortalDensity}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-2)',
          background: 'none',
          border: 0,
          padding: 0,
          cursor: 'pointer',
          opacity: showMortalDensity ? 1 : 0.45,
          color: 'var(--text-muted)',
          font: 'var(--w-regular) var(--size-data-s) / var(--lh-data-s) var(--font-sans)',
        }}
      >
        <span
          aria-hidden="true"
          data-testid="legend-density-dot"
          style={{
            display: 'inline-block',
            width: 8,
            height: 8,
            borderRadius: '50%',
            background: 'color-mix(in oklab, var(--n-7) 60%, transparent)',
          }}
        />
        mortal density
      </button>
    </div>
  );
}
