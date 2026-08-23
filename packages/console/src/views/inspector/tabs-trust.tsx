import type { AgentId, TrustMatrix, WorldState } from '@theogony/core';
import type { Faction } from '../../ds';
import { DEITY_GLYPHS, TrustEdge } from '../../ds';

/* Trust & oaths tab: `trust vector` (one TrustEdge row per other agent, from `projectTrust`)
   then `oaths sworn` (a grid of the oaths THIS agent swore) or the verbatim empty state. */

interface Props {
  agent: AgentId;
  trust: TrustMatrix;
  world: WorldState;
}

const OATH_GRID = '1.6fr 1fr 0.9fr auto';

function badgeProps(id: AgentId, world: WorldState) {
  const a = world.agents[id];
  const glyph = DEITY_GLYPHS[id]?.glyph;
  return {
    name: a?.name ?? id,
    faction: (a?.faction ?? 'none') as Faction,
    ...(glyph ? { glyph } : {}),
  };
}

export function TrustTab({ agent, trust, world }: Props) {
  const others = Object.keys(world.agents)
    .filter((id) => id !== agent)
    .sort();

  const oaths = world.oaths
    .filter((o) => o.sworn_by === agent)
    .sort((a, b) => (a.id < b.id ? -1 : 1));

  return (
    <div
      style={{
        padding: 'var(--panel-pad)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--s-5)',
      }}
    >
      <div>
        <span className="pn-label">trust vector</span>
        <div style={{ marginTop: 'var(--s-2)' }}>
          {others.map((otherId) => {
            const value = trust.trust[agent]?.[otherId] ?? 0;
            const kind = value >= 0 ? 'trust' : 'enmity';
            const strength = Math.min(1, Math.abs(value));
            return (
              <TrustEdge
                key={otherId}
                from={badgeProps(agent, world)}
                to={badgeProps(otherId, world)}
                kind={kind}
                strength={strength}
                variant="row"
              />
            );
          })}
        </div>
      </div>

      <div>
        <span className="pn-label">oaths sworn</span>
        {oaths.length === 0 ? (
          <div style={{ marginTop: 'var(--s-2)', color: 'var(--text-muted)' }}>
            No oaths held. This agent has never bound itself.
          </div>
        ) : (
          <div style={{ marginTop: 'var(--s-2)' }}>
            <div
              className="pn-label"
              style={{
                display: 'grid',
                gridTemplateColumns: OATH_GRID,
                padding: 'var(--s-2) 0',
                borderBottom: 'var(--line-1) solid var(--border-hair)',
              }}
            >
              <span>oath</span>
              <span>condition</span>
              <span>penalty</span>
              <span>state</span>
            </div>
            {oaths.map((o) => (
              <div
                key={o.id}
                style={{
                  display: 'grid',
                  gridTemplateColumns: OATH_GRID,
                  alignItems: 'center',
                  padding: 'var(--s-2) 0',
                  borderBottom: 'var(--line-1) solid var(--border-hair)',
                }}
              >
                <span className="pn-mono">
                  {o.id}
                  {o.sworn_to && ` · sworn to ${world.agents[o.sworn_to]?.name ?? o.sworn_to}`}
                </span>
                <span style={{ color: 'var(--text-body)' }}>{o.condition}</span>
                <span className="pn-mono">{o.penalty}</span>
                <span
                  className="pn-mono"
                  style={{
                    color:
                      o.status === 'broken'
                        ? 'var(--conflict-hi)'
                        : o.status === 'upheld'
                          ? 'var(--upheld-hi)'
                          : 'var(--pending-hi)',
                  }}
                >
                  {o.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
