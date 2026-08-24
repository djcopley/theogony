import type { AgentId, Scenario, SimEvent } from '@theogony/core';
import { projectTrust } from '@theogony/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { computeProjections } from '../data/projections';
import { useStore } from '../data/store';
import type { EdgeKind, Faction } from '../ds';
import { AgentBadge, DEITY_GLYPHS, EDGE_KIND, TrustEdge, powerLevel } from '../ds';

/* Relationship graph view, per design-notes §2.4: 34px header (legend + flip note) / `1fr`
   plate (ResizeObserver-measured, agent tokens on a circle, TrustEdge map lines in pixel
   space) / 64px scrubber ("morph to tick", independent of the global selected tick). */

const FLIP_WINDOW = 6;
const TRUST_THRESHOLD = 0.15;
const DEBT_THRESHOLD = 1;

export const NO_FLIP_TEXT = 'No edge has flipped in the last 6 ticks. Coalitions are stable.';

function eventsAt(events: SimEvent[], branch: string, tick: number): SimEvent[] {
  return events.filter((e) => e.branchId === branch && e.tick <= tick);
}

/** `projectTrust` folded over `events` up to (and including) `tick`, on `branch`. */
export function trustAt(scenario: Scenario, events: SimEvent[], branch: string, tick: number) {
  return projectTrust(scenario, eventsAt(events, branch, Math.max(0, tick)));
}

/** Kind mapping, per the design's edge rule: trust > 0.15 -> trust, <= -0.15 -> enmity, else a
 * debt of magnitude >= 1 -> debt, else no edge (near-zero relationships stay unrendered). */
export function edgeKindFor(trustVal: number, debtVal: number): EdgeKind | null {
  if (trustVal > TRUST_THRESHOLD) {
    return 'trust';
  }
  if (trustVal <= -TRUST_THRESHOLD) {
    return 'enmity';
  }
  if (Math.abs(debtVal) >= DEBT_THRESHOLD) {
    return 'debt';
  }
  return null;
}

/** Line thickness input: |value| clamped 0..1 for trust/enmity, debt/5 clamped 0..1 for debt. */
export function edgeStrengthFor(kind: EdgeKind, trustVal: number, debtVal: number): number {
  if (kind === 'debt') {
    return Math.max(0, Math.min(1, debtVal / 5));
  }
  return Math.max(0, Math.min(1, Math.abs(trustVal)));
}

function formatEdgeValue(kind: EdgeKind, value: number): string {
  return kind === 'debt' ? String(Math.round(value)) : value.toFixed(2);
}

function personaName(scenario: Scenario, id: AgentId): string {
  return scenario.agents.find((p) => p.name.toLowerCase() === id)?.name ?? id;
}

export interface GraphEdge {
  from: AgentId;
  to: AgentId;
  kind: EdgeKind;
  value: number;
  strength: number;
  flipped: boolean;
}

export interface GraphResult {
  edges: GraphEdge[];
  flipNote: string;
}

/** Computes every rendered edge at `tick` plus the flip note. An edge whose kind at `tick`
 * differs from its kind `FLIP_WINDOW` ticks earlier (and was a real edge back then too) is
 * flagged `flipped`, contributing one sentence to the flip note; the exact tick within the
 * window it changed at is found by scanning forward tick-by-tick. */
export function computeGraphEdges(
  scenario: Scenario,
  events: SimEvent[],
  branch: string,
  tick: number,
  agentIds: AgentId[],
): GraphResult {
  const current = trustAt(scenario, events, branch, tick);
  const windowStart = Math.max(0, tick - FLIP_WINDOW);
  const past = trustAt(scenario, events, branch, windowStart);

  const edges: GraphEdge[] = [];
  const flipSentences: string[] = [];

  for (const from of agentIds) {
    for (const to of agentIds) {
      if (from === to) {
        continue;
      }
      const trustVal = current.trust[from]?.[to] ?? 0;
      const debtVal = current.debt[from]?.[to] ?? 0;
      const kind = edgeKindFor(trustVal, debtVal);
      if (!kind) {
        continue;
      }
      const strength = edgeStrengthFor(kind, trustVal, debtVal);

      const pastTrustVal = past.trust[from]?.[to] ?? 0;
      const pastDebtVal = past.debt[from]?.[to] ?? 0;
      const pastKind = edgeKindFor(pastTrustVal, pastDebtVal);

      // A "flip" is any change in kind across the window — including a brand-new edge that
      // didn't exist (pastKind === null) 6 ticks ago. A real-kind-to-real-kind change gets the
      // "flipped {old} {oldVal} → {new} {newVal}" sentence; a no-edge-to-real-edge appearance
      // gets the design's other pattern, "turned to {kind}" (design-notes §4, e.g. "Apollo →
      // Poseidon turned to enmity at t416") — there's no meaningful "old kind/value" to report
      // when there was no edge at all. Both forms highlight the edge the same way.
      let flipped = false;
      if (pastKind !== kind) {
        flipped = true;
        let flipTick = tick;
        for (let t = windowStart + 1; t <= tick; t++) {
          const at = trustAt(scenario, events, branch, t);
          const tv = at.trust[from]?.[to] ?? 0;
          const dv = at.debt[from]?.[to] ?? 0;
          if (edgeKindFor(tv, dv) === kind) {
            flipTick = t;
            break;
          }
        }
        const names = `${personaName(scenario, from)} → ${personaName(scenario, to)}`;
        if (pastKind) {
          const oldVal = pastKind === 'debt' ? pastDebtVal : pastTrustVal;
          const newVal = kind === 'debt' ? debtVal : trustVal;
          flipSentences.push(
            `${names} flipped ${pastKind} ${formatEdgeValue(pastKind, oldVal)} → ${kind} ${formatEdgeValue(kind, newVal)} at t${flipTick}.`,
          );
        } else {
          flipSentences.push(`${names} turned to ${kind} at t${flipTick}.`);
        }
      }

      edges.push({
        from,
        to,
        kind,
        value: kind === 'debt' ? debtVal : trustVal,
        strength,
        flipped,
      });
    }
  }

  return { edges, flipNote: flipSentences.length > 0 ? flipSentences.join(' ') : NO_FLIP_TEXT };
}

interface Point {
  x: number;
  y: number;
}

/** Polar layout: r = max(60, min(W,H)*0.38), centered on the plate. */
export function polarPositions(
  ids: AgentId[],
  width: number,
  height: number,
): Record<AgentId, Point> {
  const r = Math.max(60, Math.min(width, height) * 0.38);
  const cx = width / 2;
  const cy = height / 2;
  const n = ids.length;
  const out: Record<AgentId, Point> = {};
  ids.forEach((id, i) => {
    const angle = n > 0 ? (2 * Math.PI * i) / n - Math.PI / 2 : 0;
    out[id] = { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) };
  });
  return out;
}

const GRID_BG = {
  backgroundImage:
    'linear-gradient(to right, var(--map-grid) 1px, transparent 1px), linear-gradient(to bottom, var(--map-grid) 1px, transparent 1px)',
  backgroundSize: '48px 48px',
};

function Legend() {
  const swatch = (kind: EdgeKind) => {
    const k = EDGE_KIND[kind];
    return (
      <div
        key={kind}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-2)',
          color: 'var(--text-muted)',
          fontSize: 'var(--size-data-s)',
        }}
      >
        <svg width="18" height="8" aria-hidden="true">
          <line
            x1="1"
            y1="4"
            x2="17"
            y2="4"
            stroke={k.color}
            strokeWidth={1.5}
            strokeDasharray={k.dash === 'none' ? undefined : k.dash}
          />
        </svg>
        {k.label}
      </div>
    );
  };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-4)' }}>
      {swatch('trust')}
      {swatch('debt')}
      {swatch('enmity')}
    </div>
  );
}

export function GraphView() {
  const scenario = useStore((s) => s.scenario);
  const branch = useStore((s) => s.branch);
  const events = useStore((s) => s.events);
  const tick = useStore((s) => s.tick);
  const liveTick = useStore((s) => s.liveTick);

  // "morph to tick" — independent of the global selected-tick scrubber (design-notes §2.4);
  // defaults to it but tracks the operator's own slider once they touch it.
  const [graphTick, setGraphTick] = useState(tick);
  useEffect(() => {
    setGraphTick(tick);
  }, [tick]);

  const plateRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const el = plateRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const branchEvents = useMemo(() => events.filter((e) => e.branchId === branch), [events, branch]);

  const agentIds = useMemo(
    () => (scenario ? scenario.agents.map((p) => p.name.toLowerCase()).sort() : []),
    [scenario],
  );

  const { edges, flipNote } = useMemo(() => {
    if (!scenario || !branch || agentIds.length === 0) {
      return { edges: [] as GraphEdge[], flipNote: NO_FLIP_TEXT };
    }
    return computeGraphEdges(scenario, branchEvents, branch, graphTick, agentIds);
  }, [scenario, branch, branchEvents, graphTick, agentIds]);

  const positions = useMemo(
    () => polarPositions(agentIds, size.width, size.height),
    [agentIds, size.width, size.height],
  );

  const world = useMemo(() => {
    if (!scenario || !branch) {
      return null;
    }
    return computeProjections(scenario, branchEvents, branch, graphTick).world;
  }, [scenario, branch, branchEvents, graphTick]);

  if (!scenario || !branch || !world) {
    return (
      <div
        className="pn-panel"
        style={{ flex: 1, margin: 'var(--s-4)', padding: 'var(--panel-pad)' }}
      >
        <span className="pn-label">relationship graph</span>
      </div>
    );
  }

  const hasFlip = flipNote !== NO_FLIP_TEXT;

  return (
    <div
      className="pn-panel"
      style={{
        flex: 1,
        margin: 'var(--s-4)',
        display: 'grid',
        gridTemplateRows: '34px 1fr 64px',
        minHeight: 0,
        overflow: 'hidden',
      }}
    >
      {/* Header: 34px */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-4)',
          padding: '0 var(--pad-x)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
        }}
      >
        <span className="pn-label">relationship graph</span>
        <Legend />
        <div style={{ flex: 1 }} />
        <span
          data-testid="flip-note"
          style={{
            fontSize: 'var(--size-data-s)',
            color: hasFlip ? 'var(--conflict-hi)' : 'var(--text-muted)',
          }}
        >
          {flipNote}
        </span>
      </div>

      {/* Plate: 1fr */}
      <div
        ref={plateRef}
        data-testid="graph-plate"
        style={{
          position: 'relative',
          overflow: 'hidden',
          background: 'var(--map-bg)',
          ...GRID_BG,
        }}
      >
        {size.width > 0 && size.height > 0 && (
          <svg
            width={size.width}
            height={size.height}
            aria-hidden="true"
            style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}
          >
            {edges.map((edge) => {
              const from = positions[edge.from];
              const to = positions[edge.to];
              if (!from || !to) {
                return null;
              }
              return (
                <TrustEdge
                  key={`${edge.from}-${edge.to}`}
                  variant="map"
                  kind={edge.kind}
                  strength={edge.strength}
                  highlighted={edge.flipped}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                />
              );
            })}
          </svg>
        )}

        {agentIds.map((id) => {
          const pos = positions[id];
          if (!pos) {
            return null;
          }
          const agent = world.agents[id];
          const glyph = DEITY_GLYPHS[id]?.glyph;
          return (
            <div
              key={id}
              style={{
                position: 'absolute',
                left: pos.x,
                top: pos.y,
                transform: 'translate(-50%, -50%)',
              }}
            >
              <AgentBadge
                size="token"
                name={agent?.name ?? id}
                faction={(agent?.faction ?? 'none') as Faction}
                power={powerLevel(agent?.power ?? 0)}
                inactive={agent ? !agent.alive : false}
                {...(glyph ? { glyph } : {})}
              />
            </div>
          );
        })}
      </div>

      {/* Footer: 64px */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-3)',
          padding: '0 var(--pad-x)',
          borderTop: 'var(--line-1) solid var(--border-line)',
        }}
      >
        <span className="pn-label">morph to tick</span>
        <input
          type="range"
          min={0}
          max={liveTick}
          value={graphTick}
          onChange={(e) => setGraphTick(Number(e.target.value))}
          aria-label="morph to tick"
          style={{ flex: 1 }}
        />
        <span className="pn-mono" style={{ fontSize: 'var(--size-data-s)' }}>
          t{graphTick}
        </span>
      </div>
    </div>
  );
}
