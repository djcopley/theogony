import type { MouseEventHandler } from 'react';
import { AgentBadge, type AgentBadgeProps } from './agent-badge';

/* The relationship between two agents.
   Thickness = strength (0..1). Sign = kind: trust | debt | enmity.
     trust  → neutral structural line (a relationship is not an outcome)
     debt   → amber, dashed: declared but unsettled
     enmity → red: belief divergence / conflict
   variant="row" for the inspector list, variant="map" to draw the edge on the plate.

   Ported from design/_ds/_ds_bundle.js (components/telemetry/TrustEdge.jsx). */

export type EdgeKind = 'trust' | 'debt' | 'enmity';

interface EdgeKindStyle {
  color: string;
  dash: string;
  label: string;
}

export const EDGE_KIND: Record<EdgeKind, EdgeKindStyle> = {
  trust: { color: 'var(--n-6)', dash: 'none', label: 'trust' },
  debt: { color: 'var(--pending)', dash: '3 3', label: 'debt' },
  enmity: { color: 'var(--conflict)', dash: 'none', label: 'enmity' },
};

export const thickness = (strength: number): number =>
  1 + Math.round(Math.max(0, Math.min(1, strength)) * 5);

export interface TrustEdgeProps {
  from?: AgentBadgeProps;
  to?: AgentBadgeProps;
  strength?: number;
  kind?: EdgeKind;
  value?: number | string;
  variant?: 'row' | 'map';
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  onClick?: MouseEventHandler;
  highlighted?: boolean;
}

export function TrustEdge({
  from,
  to,
  strength = 0.5,
  kind = 'trust',
  value,
  variant = 'row',
  x1 = 0,
  y1 = 0,
  x2 = 100,
  y2 = 0,
  onClick,
  highlighted = false,
}: TrustEdgeProps) {
  const k = EDGE_KIND[kind] ?? EDGE_KIND.trust;
  const w = thickness(strength);

  if (variant === 'map') {
    return (
      // biome-ignore lint/a11y/useKeyWithClickEvents: ported verbatim from the design bundle; graph edges are pointer-driven map affordances.
      <g onClick={onClick} style={{ cursor: onClick ? 'pointer' : 'default' }}>
        <line
          x1={x1}
          y1={y1}
          x2={x2}
          y2={y2}
          stroke={k.color}
          strokeWidth={w}
          strokeDasharray={k.dash === 'none' ? undefined : k.dash}
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
          opacity={highlighted ? 0.95 : 0.5}
          style={{
            transition:
              'opacity var(--dur-state) var(--ease-state), stroke-width var(--dur-state) var(--ease-state)',
          }}
        />
      </g>
    );
  }

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: ported verbatim from the design bundle; the row is a pointer-driven inspector affordance.
    <div
      onClick={onClick}
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(90px, 1fr) 72px minmax(90px, 1fr) 54px',
        alignItems: 'center',
        gap: 'var(--gap-inline)',
        minHeight: 'var(--row-h)',
        padding: 'var(--pad-y) 0',
        borderBottom: 'var(--line-1) solid var(--border-hair)',
        cursor: onClick ? 'pointer' : 'default',
      }}
    >
      {from ? <AgentBadge size="inline" showPower={false} {...from} /> : <span />}
      <span
        style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}
        title={`${k.label} · strength ${Math.round(strength * 100)}%`}
      >
        <svg width="68" height={w + 4} viewBox={`0 0 68 ${w + 4}`} aria-hidden="true">
          <line
            x1="1"
            y1={(w + 4) / 2}
            x2="67"
            y2={(w + 4) / 2}
            stroke={k.color}
            strokeWidth={w}
            strokeDasharray={k.dash === 'none' ? undefined : k.dash}
            strokeLinecap="round"
            opacity={highlighted ? 1 : 0.8}
          />
        </svg>
        <span
          style={{
            font: 'var(--w-bold) var(--size-data-s) / var(--lh-data-s) var(--font-sans)',
            letterSpacing: 'var(--track-label)',
            textTransform: 'uppercase',
            color:
              kind === 'trust'
                ? 'var(--text-muted)'
                : kind === 'debt'
                  ? 'var(--pending-hi)'
                  : 'var(--conflict-hi)',
          }}
        >
          {k.label}
        </span>
      </span>
      {to ? <AgentBadge size="inline" showPower={false} {...to} /> : <span />}
      <span
        className="pn-mono"
        style={{ fontSize: 'var(--size-data-s)', color: 'var(--text-body)', textAlign: 'right' }}
      >
        {value != null ? value : `${Math.round(strength * 100)}%`}
      </span>
    </div>
  );
}
