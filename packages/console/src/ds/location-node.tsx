import type { CSSProperties } from 'react';
import { AgentBadge, type AgentBadgeProps } from './agent-badge';
import { Glyph, SYSTEM_GLYPHS } from './glyph';
import type { Faction } from './types';

/* A place on the map: name, occupant stack, count badge, expand affordance.
   Labeling rule — icon plus name, label anchored BELOW the node. Above ~5 occupants the
   stack collapses to icon-only tokens and the full roster moves into the tooltip/expansion.

   Ported from design/_ds/_ds_bundle.js (components/map/LocationNode.jsx). */

const CROWD_LIMIT = 5;

export interface LocationNodeProps {
  name: string;
  glyph?: string;
  occupants?: AgentBadgeProps[];
  faction?: Faction;
  expanded?: boolean;
  onToggle?: () => void;
  onSelectAgent?: (occupant: AgentBadgeProps) => void;
  selected?: boolean;
  crowdLimit?: number;
  style?: CSSProperties;
}

export function LocationNode({
  name,
  glyph = SYSTEM_GLYPHS.temple,
  occupants = [],
  faction = 'none',
  expanded = false,
  onToggle,
  onSelectAgent,
  selected = false,
  crowdLimit = CROWD_LIMIT,
  style,
}: LocationNodeProps) {
  const hue = faction === 'none' ? 'var(--f-none)' : `var(--f-${faction})`;
  const crowded = occupants.length > crowdLimit;
  const shown = expanded ? occupants : occupants.slice(0, crowdLimit);
  const roster = occupants.map((o) => `${o.name}${o.domain ? ` · ${o.domain}` : ''}`).join('\n');

  return (
    <div
      style={{
        display: 'inline-flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 'var(--s-2)',
        minWidth: 96,
        ...style,
      }}
    >
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: ported verbatim from the design bundle; the plate is a pointer-driven map affordance. */}
      <div
        onClick={onToggle}
        title={crowded && !expanded ? `${name} — ${occupants.length} present\n${roster}` : name}
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 46,
          height: 46,
          borderRadius: 'var(--r-2)',
          background: `color-mix(in oklab, ${hue} 12%, var(--surface-panel))`,
          border: `var(--line-1) solid ${selected ? hue : 'var(--map-edge)'}`,
          boxShadow: selected
            ? `0 0 0 var(--line-2) color-mix(in oklab, ${hue} 30%, transparent)`
            : 'none',
          color: `color-mix(in oklab, ${hue} 70%, var(--text-primary))`,
          cursor: onToggle ? 'pointer' : 'default',
          transition:
            'border-color var(--dur-state) var(--ease-state), box-shadow var(--dur-state) var(--ease-state)',
        }}
      >
        <Glyph name={glyph} size={26} />
        <span
          className="pn-mono"
          style={{
            position: 'absolute',
            top: -7,
            right: -7,
            minWidth: 18,
            height: 16,
            padding: '0 4px',
            borderRadius: 'var(--r-pill)',
            background: occupants.length
              ? `color-mix(in oklab, ${hue} 30%, var(--surface-raised))`
              : 'var(--surface-raised)',
            border: `var(--line-1) solid ${occupants.length ? hue : 'var(--border-strong)'}`,
            color: 'var(--text-primary)',
            fontSize: 'var(--size-data-s)',
            lineHeight: '14px',
            textAlign: 'center',
          }}
        >
          {occupants.length}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
        <span
          style={{
            font: 'var(--w-bold) var(--size-data-m) / var(--lh-data-m) var(--font-sans)',
            color: 'var(--text-primary)',
            whiteSpace: 'nowrap',
          }}
        >
          {name}
        </span>
        {onToggle && (
          // biome-ignore lint/a11y/useKeyWithClickEvents: ported verbatim from the design bundle; expand/collapse is a secondary pointer affordance beside the label.
          <span
            onClick={(e) => {
              e.stopPropagation();
              onToggle?.();
            }}
            title={expanded ? 'Collapse roster' : 'Expand roster'}
            style={{ display: 'inline-flex', color: 'var(--text-muted)', cursor: 'pointer' }}
          >
            <Glyph name={expanded ? SYSTEM_GLYPHS.remove : SYSTEM_GLYPHS.add} size={10} />
          </span>
        )}
      </div>
      {occupants.length > 0 && (
        <div
          title={crowded && !expanded ? roster : undefined}
          style={{
            display: 'flex',
            flexDirection: expanded ? 'column' : 'row',
            alignItems: expanded ? 'stretch' : 'center',
            gap: expanded ? 'var(--s-1)' : 'var(--s-2)',
            flexWrap: expanded ? 'nowrap' : 'wrap',
            justifyContent: 'center',
            maxWidth: 180,
          }}
        >
          {shown.map((o) => (
            <AgentBadge
              key={o.name}
              {...o}
              size={expanded ? 'row' : 'token'}
              iconOnly={!expanded && crowded}
              showDomain={expanded}
              showPower={expanded}
              onClick={onSelectAgent ? () => onSelectAgent(o) : undefined}
            />
          ))}
          {!expanded && crowded && (
            <span
              className="pn-mono"
              style={{
                fontSize: 'var(--size-data-s)',
                color: 'var(--text-muted)',
                alignSelf: 'center',
              }}
            >
              +{occupants.length - crowdLimit}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
