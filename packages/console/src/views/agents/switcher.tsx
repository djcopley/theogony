import type { WorldState } from '@theogony/core';
import { useStore } from '../../data/store';
import type { Faction } from '../../ds';
import { AgentBadge, DEITY_GLYPHS, powerLevel } from '../../ds';
import { agentOrder } from './order';

/* Left column of an agent's detail (190–232px): the way back to the table, and every other agent
   one click away. Keeping the whole pantheon here is what makes the detail a level of the agents
   view rather than a separate screen — comparing two gods is a click, not a round trip. */

interface Props {
  world: WorldState;
  divergence: Record<string, number>;
}

export function AgentSwitcher({ world, divergence }: Props) {
  const selected = useStore((s) => s.selection.agent);
  const openAgent = useStore((s) => s.openAgent);
  const backToAgentList = useStore((s) => s.backToAgentList);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        minHeight: 0,
        minWidth: 0,
        borderRight: 'var(--line-1) solid var(--border-line)',
        background: 'var(--surface-panel)',
      }}
    >
      <button
        type="button"
        onClick={backToAgentList}
        title="Back to the agent table — esc"
        style={{
          flex: '0 0 auto',
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-3)',
          height: 34,
          padding: '0 var(--panel-pad)',
          background: 'transparent',
          border: 0,
          borderBottom: 'var(--line-1) solid var(--border-hair)',
          color: 'var(--text-muted)',
          font: 'var(--w-bold) var(--size-data-s) / 1 var(--font-sans)',
          letterSpacing: 'var(--track-label)',
          textTransform: 'uppercase',
          cursor: 'pointer',
        }}
      >
        <span className="pn-mono" style={{ fontSize: 'var(--size-data-m)', letterSpacing: 0 }}>
          ‹
        </span>
        <span>all agents</span>
      </button>

      <div className="pn-scroll" style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {agentOrder(world).map((id) => {
          const agent = world.agents[id];
          if (!agent) {
            return null;
          }
          const active = selected === id;
          const wrong = divergence[id] ?? 0;
          const glyph = DEITY_GLYPHS[id]?.glyph;
          return (
            <button
              key={id}
              type="button"
              onClick={() => openAgent(id)}
              title={`${agent.name} · ${agent.domain}${agent.alive ? ` — ${world.locations[agent.location]?.name ?? agent.location}` : ' — dead'}`}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--s-3)',
                minHeight: 'var(--row-h)',
                padding: 'var(--s-2) var(--panel-pad)',
                background: active ? 'var(--surface-selected)' : 'transparent',
                border: 0,
                borderBottom: 'var(--line-1) solid var(--border-hair)',
                borderLeft: `var(--line-2) solid ${active ? `var(--f-${agent.faction})` : 'transparent'}`,
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <AgentBadge
                name={agent.name}
                faction={agent.faction as Faction}
                power={powerLevel(agent.alive ? agent.power : 0)}
                size="row"
                inactive={!agent.alive}
                {...(glyph ? { glyph } : {})}
              />
              <div style={{ flex: 1, minWidth: 0 }} />
              <span
                className="pn-mono"
                style={{
                  flex: '0 0 auto',
                  fontSize: 'var(--size-data-s)',
                  color: agent.alive ? 'var(--conflict-hi)' : 'var(--text-inactive)',
                }}
              >
                {!agent.alive ? 'dead' : wrong > 0 ? `${wrong} diverged` : ''}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
