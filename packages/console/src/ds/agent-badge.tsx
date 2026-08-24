import type { CSSProperties, KeyboardEvent, MouseEvent, MouseEventHandler } from 'react';
import { Glyph } from './glyph';
import type { Faction } from './types';

/* The identity primitive. Glyph + name + faction hue + power indicator.
   Three sizes — inline (in log text), row (roster), token (map) — same colors in all three.
   Labeling rule: icon plus name everywhere. The only exception is a crowded map location,
   where `iconOnly` drops the label and the roster moves to a tooltip.

   Ported from design/_ds/_ds_bundle.js (components/identity/AgentBadge.jsx). */

export const BADGE_HUE: Record<Faction, [string, string]> = {
  olympus: ['var(--f-olympus)', 'var(--f-olympus-hi)'],
  sea: ['var(--f-sea)', 'var(--f-sea-hi)'],
  oracle: ['var(--f-oracle)', 'var(--f-oracle-hi)'],
  underworld: ['var(--f-underworld)', 'var(--f-underworld-hi)'],
  cyprus: ['var(--f-cyprus)', 'var(--f-cyprus-hi)'],
  forge: ['var(--f-forge)', 'var(--f-forge-hi)'],
  none: ['var(--f-none)', 'var(--n-8)'],
};

/**
 * Maps the engine's raw power currency (`agent.power`, unbounded — the triad scenario runs
 * ~85-100, olympus runs ~8-16) down to the design's 0-5 badge fill level. `AgentBadge`'s `power`
 * prop is itself already a 0-5 level (it just clamps to that range, see `p` below) — every call
 * site that holds the raw currency (roster rows, map occupants/traveling tokens, the inspector
 * header, the relationship graph) must run it through this ONE helper first rather than passing
 * the currency straight through (Task 21 fix round 1: they previously all did, silently
 * saturating every agent with power >= 5 at a full 5-pip meter with no way to tell them apart).
 * Scenario authors use the same helper to decide `modelTier: 'best'` (power level >= 4).
 */
export function powerLevel(power: number): number {
  return Math.max(0, Math.min(5, Math.round(power / 4)));
}

type BadgeSize = 'inline' | 'row' | 'token';

const BADGE_SIZES: Record<BadgeSize, { box: string; glyph: number; font: string; radius: string }> =
  {
    inline: {
      box: 'var(--token-inline)',
      glyph: 10,
      font: 'var(--size-data-m)',
      radius: 'var(--r-1)',
    },
    row: { box: 'var(--token-row)', glyph: 13, font: 'var(--size-data-m)', radius: 'var(--r-1)' },
    token: {
      box: 'var(--token-map)',
      glyph: 17,
      font: 'var(--size-data-s)',
      radius: 'var(--r-token)',
    },
  };

export interface PowerMeterProps {
  power?: number;
  hue?: string;
  cells?: number;
}

export function PowerMeter({ power = 0, hue = 'var(--f-none)', cells = 5 }: PowerMeterProps) {
  return (
    <span
      style={{ display: 'inline-flex', gap: 1, alignItems: 'flex-end' }}
      aria-label={`power ${power} of ${cells}`}
    >
      {Array.from({ length: cells }, (_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed-length tick marks, no reordering.
          key={i}
          style={{
            width: 2,
            height: 3 + i * 2,
            background: i < power ? hue : 'var(--n-4)',
            transition: 'background var(--dur-state) var(--ease-state)',
          }}
        />
      ))}
    </span>
  );
}

export interface AgentBadgeProps {
  name: string;
  domain?: string;
  glyph?: string;
  faction?: Faction;
  power?: number;
  size?: BadgeSize;
  showDomain?: boolean;
  showPower?: boolean;
  iconOnly?: boolean;
  inactive?: boolean;
  selected?: boolean;
  count?: number;
  onClick?: MouseEventHandler<HTMLSpanElement> | undefined;
  title?: string;
  style?: CSSProperties;
}

export function AgentBadge({
  name,
  domain,
  glyph,
  faction = 'none',
  power = 3,
  size = 'row',
  showDomain = false,
  showPower = size !== 'inline',
  iconOnly = false,
  inactive = false,
  selected = false,
  count,
  onClick,
  title,
  style,
}: AgentBadgeProps) {
  const [hue, hueHi] = BADGE_HUE[faction] ?? BADGE_HUE.none;
  const s = BADGE_SIZES[size] ?? BADGE_SIZES.row;
  const p = Math.max(0, Math.min(5, power));
  const weight = inactive ? 'var(--power-1)' : `var(--power-${p})`;
  const plateHue = inactive ? 'var(--f-none)' : hue;
  const fill = `color-mix(in oklab, ${plateHue} ${weight}, transparent)`;
  const glyphColor = inactive ? 'var(--text-inactive)' : p >= 4 ? 'var(--text-inverse)' : hueHi;
  const nameColor = inactive
    ? 'var(--text-inactive)'
    : size === 'token'
      ? 'var(--text-primary)'
      : hueHi;

  const plate = (
    <span
      style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: s.box,
        height: s.box,
        flex: '0 0 auto',
        borderRadius: s.radius,
        background: fill,
        border: `var(--line-1) solid color-mix(in oklab, ${plateHue} ${inactive ? '35%' : '65%'}, transparent)`,
        color: glyphColor,
        boxShadow: size === 'token' ? 'var(--shadow-token)' : 'none',
        transition:
          'background var(--dur-state) var(--ease-state), border-color var(--dur-state) var(--ease-state)',
      }}
    >
      <Glyph name={glyph} size={s.glyph} />
      {count != null && (
        <span
          className="pn-mono"
          style={{
            position: 'absolute',
            right: -5,
            bottom: -5,
            minWidth: 14,
            height: 14,
            padding: '0 3px',
            borderRadius: 'var(--r-pill)',
            background: 'var(--surface-raised)',
            border: 'var(--line-1) solid var(--border-strong)',
            color: 'var(--text-primary)',
            fontSize: 'var(--size-data-s)',
            lineHeight: '12px',
            textAlign: 'center',
          }}
        >
          {count}
        </span>
      )}
    </span>
  );

  const label = (
    <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0, gap: 0 }}>
      <span
        style={{
          font: `var(--w-bold) ${s.font} / var(--lh-data-m) var(--font-sans)`,
          color: nameColor,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {name}
      </span>
      {showDomain && domain && (
        <span
          style={{
            font: 'var(--w-regular) var(--size-data-s) / var(--lh-data-s) var(--font-sans)',
            color: 'var(--text-muted)',
          }}
        >
          · {domain}
        </span>
      )}
    </span>
  );

  const interactive = !!onClick;
  // Additive (not part of the ported design bundle): a `role="button"` span with a click handler
  // is not keyboard-operable on its own — no native element gives it Enter/Space activation for
  // free. Every new interactive control needs this (a11y-debt direction already ledgered).
  const onKeyDown = interactive
    ? (e: KeyboardEvent<HTMLSpanElement>) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick?.(e as unknown as MouseEvent<HTMLSpanElement>);
        }
      }
    : undefined;
  const common = {
    onClick,
    onKeyDown,
    title: title || (domain ? `${name} · ${domain}` : name),
    tabIndex: interactive ? 0 : undefined,
    role: interactive ? 'button' : undefined,
  } as const;

  if (size === 'token') {
    return (
      <span
        {...common}
        style={{
          display: 'inline-flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 'var(--s-1)',
          cursor: interactive ? 'pointer' : 'default',
          ...style,
        }}
      >
        {plate}
        {!iconOnly && (
          <span
            style={{
              font: 'var(--w-bold) var(--size-data-s) / var(--lh-data-s) var(--font-sans)',
              color: selected ? 'var(--text-primary)' : 'var(--text-body)',
              padding: '0 3px',
              borderRadius: 'var(--r-1)',
              background: 'color-mix(in oklab, var(--map-bg) 78%, transparent)',
              whiteSpace: 'nowrap',
            }}
          >
            {name}
          </span>
        )}
      </span>
    );
  }

  return (
    <span
      {...common}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 'var(--gap-inline)',
        minWidth: 0,
        maxWidth: '100%',
        padding: size === 'row' ? '2px 6px 2px 3px' : '0 3px 0 2px',
        borderRadius: 'var(--r-1)',
        background: selected ? 'var(--surface-selected)' : 'transparent',
        outline: selected
          ? `var(--line-1) solid color-mix(in oklab, ${hue} 55%, transparent)`
          : 'none',
        cursor: interactive ? 'pointer' : 'default',
        verticalAlign: size === 'inline' ? 'baseline' : undefined,
        ...style,
      }}
    >
      {plate}
      {label}
      {showPower && <PowerMeter power={inactive ? 0 : p} hue={hueHi} />}
    </span>
  );
}
