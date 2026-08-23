/* A number that changed: value plus signed delta since the last tick.
   Used for power, worship, trust.

   Discipline: direction is carried TYPOGRAPHICALLY (▲/▼ and the sign), not by hue.
   Green and red are reserved channels — a rising power score is not "good news",
   so the default tone is neutral. Pass tone="conflict" only when the delta itself
   encodes a violation or belief divergence, tone="upheld" when it encodes a
   confirmed resolution, tone="pending" when the change is declared but unexecuted.

   Ported from design/_ds/_ds_bundle.js (components/telemetry/StatDelta.jsx). */

export type StatTone = 'neutral' | 'upheld' | 'pending' | 'conflict';

const STAT_TONE: Record<StatTone, string> = {
  neutral: 'var(--text-muted)',
  upheld: 'var(--upheld-hi)',
  pending: 'var(--pending-hi)',
  conflict: 'var(--conflict-hi)',
};

type StatSize = 's' | 'm' | 'l';

const STAT_SIZE: Record<StatSize, { value: string; delta: string }> = {
  s: { value: 'var(--size-data-m)', delta: 'var(--size-data-s)' },
  m: { value: 'var(--size-data-l)', delta: 'var(--size-data-s)' },
  l: { value: 'var(--size-h2)', delta: 'var(--size-data-m)' },
};

export interface StatDeltaProps {
  label?: string;
  value: number | string;
  delta?: number;
  unit?: string;
  tone?: StatTone;
  size?: StatSize;
  precision?: number;
  showZero?: boolean;
  align?: 'left' | 'right';
  hueRef?: string;
}

export function StatDelta({
  label,
  value,
  delta = 0,
  unit,
  tone = 'neutral',
  size = 'm',
  precision = 0,
  showZero = false,
  align = 'left',
  hueRef,
}: StatDeltaProps) {
  const s = STAT_SIZE[size] ?? STAT_SIZE.m;
  const n = Number(delta);
  const up = n > 0;
  const flat = n === 0;
  const color = flat ? 'var(--text-inactive)' : (STAT_TONE[tone] ?? STAT_TONE.neutral);
  const fmt = (x: number | string) => (typeof x === 'number' ? x.toFixed(precision) : x);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        alignItems: align === 'right' ? 'flex-end' : 'flex-start',
      }}
    >
      {label && <span className="pn-label">{label}</span>}
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 'var(--s-3)' }}>
        <span
          className="pn-mono"
          style={{
            fontSize: s.value,
            fontWeight: 'var(--w-bold)',
            color: hueRef ? `var(--f-${hueRef}-hi)` : 'var(--text-primary)',
            lineHeight: 1.1,
          }}
        >
          {fmt(value)}
          {unit && (
            <span
              style={{
                color: 'var(--text-muted)',
                fontWeight: 'var(--w-regular)',
                fontSize: 'var(--size-data-s)',
              }}
            >
              {unit}
            </span>
          )}
        </span>
        {(!flat || showZero) && (
          <span
            className="pn-mono"
            title={`${up ? 'up' : flat ? 'unchanged' : 'down'} since last tick`}
            style={{
              fontSize: s.delta,
              color,
              display: 'inline-flex',
              alignItems: 'baseline',
              gap: 2,
              transition: 'color var(--dur-state) var(--ease-state)',
            }}
          >
            <span aria-hidden="true" style={{ fontSize: '0.8em' }}>
              {flat ? '·' : up ? '▲' : '▼'}
            </span>
            {flat ? '0' : `${up ? '+' : '−'}${fmt(Math.abs(n))}`}
          </span>
        )}
      </div>
    </div>
  );
}
