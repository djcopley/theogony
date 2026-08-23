import type { MouseEventHandler, ReactNode } from 'react';
import { AgentBadge, type AgentBadgeProps } from './agent-badge';
import { Glyph, SYSTEM_GLYPHS } from './glyph';

/* One entry in the log. Timestamp, actor badge, verb, target, outcome state.
   Colour-coded by OUTCOME, never by actor — the actor's hue lives inside its badge.

   Ported from design/_ds/_ds_bundle.js (components/log/EventRow.jsx). */

export type Outcome = 'upheld' | 'pending' | 'conflict' | 'violation' | 'neutral';

interface OutcomeStyle {
  fg: string;
  bar: string;
  fill: string;
  line: string;
  glyph: string | null;
  label: string;
}

export const OUTCOME_STYLE: Record<Outcome, OutcomeStyle> = {
  upheld: {
    fg: 'var(--upheld-hi)',
    bar: 'var(--upheld)',
    fill: 'var(--upheld-fill)',
    line: 'var(--upheld-line)',
    glyph: SYSTEM_GLYPHS.upheld ?? null,
    label: 'upheld',
  },
  pending: {
    fg: 'var(--pending-hi)',
    bar: 'var(--pending)',
    fill: 'var(--pending-fill)',
    line: 'var(--pending-line)',
    glyph: SYSTEM_GLYPHS.pending ?? null,
    label: 'pending',
  },
  conflict: {
    fg: 'var(--conflict-hi)',
    bar: 'var(--conflict)',
    fill: 'var(--conflict-fill)',
    line: 'var(--conflict-line)',
    glyph: SYSTEM_GLYPHS.conflict ?? null,
    label: 'conflict',
  },
  violation: {
    fg: 'var(--conflict-hi)',
    bar: 'var(--conflict)',
    fill: 'var(--conflict-fill)',
    line: 'var(--conflict-line)',
    glyph: SYSTEM_GLYPHS.violation ?? null,
    label: 'violation',
  },
  neutral: {
    fg: 'var(--text-muted)',
    bar: 'var(--n-5)',
    fill: 'transparent',
    line: 'var(--border-line)',
    glyph: null,
    label: '—',
  },
};

export interface OutcomeChipProps {
  outcome?: Outcome;
  showLabel?: boolean;
}

export function OutcomeChip({ outcome = 'neutral', showLabel = true }: OutcomeChipProps) {
  const o = OUTCOME_STYLE[outcome] ?? OUTCOME_STYLE.neutral;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 3,
        height: 16,
        padding: '0 5px',
        borderRadius: 'var(--r-1)',
        background: o.fill,
        border: `var(--line-1) solid ${o.line}`,
        color: o.fg,
        font: 'var(--w-bold) var(--size-data-s) / 14px var(--font-sans)',
        letterSpacing: 'var(--track-label)',
        textTransform: 'uppercase',
        whiteSpace: 'nowrap',
      }}
    >
      {o.glyph && <Glyph name={o.glyph} size={9} />}
      {showLabel && o.label}
    </span>
  );
}

export interface EventRowProps {
  tick?: number;
  time?: string;
  actor?: AgentBadgeProps;
  verb: ReactNode;
  target?: ReactNode;
  outcome?: Outcome;
  eventId?: string;
  detail?: ReactNode;
  selected?: boolean;
  onSelect?: MouseEventHandler<HTMLDivElement>;
  showId?: boolean;
  /** Operator interference (Spec §B3.7): additive, defaults false so every existing call site
   * keeps its outcome-driven bar. When true, the left edge turns amber regardless of outcome and
   * a mono `operator` tag renders next to the event id — divine interference must read as
   * visually distinct from an ordinary agent action everywhere it appears in the log. */
  interference?: boolean;
}

export function EventRow({
  tick,
  time,
  actor,
  verb,
  target,
  outcome = 'neutral',
  eventId,
  detail,
  selected = false,
  onSelect,
  showId = true,
  interference = false,
}: EventRowProps) {
  const o = OUTCOME_STYLE[outcome] ?? OUTCOME_STYLE.neutral;
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: ported verbatim from the design bundle; row selection is a pointer affordance in every surface that uses EventRow.
    <div
      onClick={onSelect}
      role={onSelect ? 'button' : 'row'}
      tabIndex={onSelect ? 0 : undefined}
      style={{
        display: 'grid',
        gridTemplateColumns: 'var(--line-2) 52px 62px minmax(120px, 200px) 1fr auto auto',
        alignItems: 'center',
        columnGap: 'var(--gap-inline)',
        minHeight: 'var(--row-h)',
        padding: 'var(--pad-y) var(--pad-x) var(--pad-y) 0',
        background: selected ? 'var(--surface-selected)' : 'transparent',
        borderBottom: 'var(--line-1) solid var(--border-hair)',
        cursor: onSelect ? 'pointer' : 'default',
        transition: 'background var(--dur-state) var(--ease-state)',
      }}
      onMouseEnter={(e) => {
        if (!selected) e.currentTarget.style.background = 'var(--surface-hover)';
      }}
      onMouseLeave={(e) => {
        if (!selected) e.currentTarget.style.background = 'transparent';
      }}
    >
      <span
        style={{
          alignSelf: 'stretch',
          background: interference ? 'var(--pending)' : o.bar,
          borderRadius: '0 1px 1px 0',
        }}
      />
      <span
        className="pn-mono"
        style={{ fontSize: 'var(--size-data-s)', color: 'var(--text-muted)' }}
      >
        {tick != null ? `t${tick}` : ''}
      </span>
      <span
        className="pn-mono"
        style={{ fontSize: 'var(--size-data-s)', color: 'var(--text-inactive)' }}
      >
        {time}
      </span>
      {actor ? <AgentBadge size="inline" showPower={false} {...actor} /> : <span />}
      <span
        style={{
          minWidth: 0,
          fontSize: 'var(--font-size-row)',
          color: 'var(--text-body)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        <span style={{ color: 'var(--text-primary)', fontWeight: 'var(--w-bold)' }}>{verb}</span>
        {target && <span style={{ color: 'var(--text-muted)' }}> → </span>}
        {target}
        {detail && <span style={{ color: 'var(--text-inactive)' }}> {detail}</span>}
      </span>
      <OutcomeChip outcome={outcome} />
      {(showId || interference) && (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
          {interference && (
            <span
              className="pn-mono"
              style={{
                fontSize: 'var(--size-data-s)',
                fontWeight: 'var(--w-bold)',
                letterSpacing: 'var(--track-label)',
                textTransform: 'uppercase',
                color: 'var(--pending-hi)',
              }}
            >
              operator
            </span>
          )}
          {showId && (
            <span
              className="pn-mono"
              style={{ fontSize: 'var(--size-data-s)', color: 'var(--text-inactive)' }}
            >
              {eventId}
            </span>
          )}
        </span>
      )}
    </div>
  );
}
