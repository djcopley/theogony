import type { AgentState, TickPhase, WorldState } from '@theogony/core';
import { displayPhase } from '@theogony/core';
import type { Projections } from '../../data/projections';
import { useStore } from '../../data/store';
import type { Faction } from '../../ds';
import { AgentBadge, DEITY_GLYPHS, powerLevel } from '../../ds';
import { agentOrder } from './order';
import { BeliefsTab } from './tabs-beliefs';
import { ContextTab } from './tabs-context';
import { InboxTab } from './tabs-inbox';
import { IntentTab } from './tabs-intent';
import { LedgerTab } from './tabs-ledger';
import { ReasoningTab } from './tabs-reasoning';
import { TrustTab } from './tabs-trust';

/* One agent's detail — level two of the agents view, and the only screen that renders an agent's
   exact assembled prompt (Spec §B3.4). Seven tabs, underline colored by the agent's faction.

   The header is a breadcrumb rather than a title: `agents / {badge}` with a prev/next stepper, so
   the operator always knows this is a level of the agents table and can walk the pantheon without
   going back up. */

const TABS = [
  { key: 'context', label: 'Assembled context' },
  { key: 'reasoning', label: 'Reasoning' },
  { key: 'intent', label: 'Intent & tools' },
  { key: 'beliefs', label: 'Beliefs' },
  { key: 'inbox', label: 'Inbox' },
  { key: 'trust', label: 'Trust & oaths' },
  { key: 'ledger', label: 'Ledger' },
] as const;

export type TabKey = (typeof TABS)[number]['key'];

export function tabKeyOf(tab: string | null): TabKey {
  return TABS.find((t) => t.key === tab)?.key ?? 'context';
}

interface Props {
  agent: AgentState;
  world: WorldState;
  proj: Projections;
  runId: string;
  branch: string;
  tick: number;
  phase: TickPhase | null;
}

function stepButtonStyle() {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: 20,
    height: 20,
    background: 'transparent',
    border: 'var(--line-1) solid var(--border-strong)',
    borderRadius: 'var(--r-1)',
    color: 'var(--text-muted)',
    fontSize: 'var(--size-data-m)',
    cursor: 'pointer',
  } as const;
}

export function AgentDetail({ agent, world, proj, runId, branch, tick, phase }: Props) {
  const selectedTab = useStore((s) => s.selection.tab);
  const setSelection = useStore((s) => s.setSelection);
  const openAgent = useStore((s) => s.openAgent);
  const backToAgentList = useStore((s) => s.backToAgentList);
  const events = useStore((s) => s.events);

  const tab = tabKeyOf(selectedTab);
  const faction = agent.faction as Faction;
  const glyph = DEITY_GLYPHS[agent.id]?.glyph;
  const branchEvents = events.filter((e) => e.branchId === branch);
  const beliefs = proj.beliefs[agent.id] ?? [];

  const order = agentOrder(world);
  const step = (dir: 1 | -1) => {
    if (order.length === 0) {
      return;
    }
    const at = order.indexOf(agent.id);
    const next = order[(at + dir + order.length) % order.length];
    if (next) {
      openAgent(next);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, minWidth: 0 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--s-3)',
          minWidth: 0,
          height: 44,
          minHeight: 44,
          padding: '0 var(--panel-pad)',
          borderBottom: 'var(--line-1) solid var(--border-hair)',
          background: 'var(--surface-panel)',
          overflow: 'hidden',
        }}
      >
        <button
          type="button"
          onClick={backToAgentList}
          title="Back to the agent table — esc"
          className="pn-label"
          style={{
            flex: '0 0 auto',
            padding: 0,
            background: 'transparent',
            border: 0,
            color: 'var(--text-muted)',
            cursor: 'pointer',
          }}
        >
          agents
        </button>
        <span
          className="pn-mono"
          style={{
            flex: '0 0 auto',
            fontSize: 'var(--size-data-m)',
            color: 'var(--text-inactive)',
          }}
        >
          /
        </span>
        <div style={{ flex: '0 1 auto', minWidth: 110, maxHeight: 26, overflow: 'hidden' }}>
          <AgentBadge
            name={agent.name}
            domain={agent.domain}
            faction={faction}
            power={powerLevel(agent.alive ? agent.power : 0)}
            size="row"
            showDomain
            inactive={!agent.alive}
            {...(glyph ? { glyph } : {})}
          />
        </div>
        <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 2 }}>
          <button
            type="button"
            onClick={() => step(-1)}
            title="Previous agent"
            className="pn-mono"
            style={stepButtonStyle()}
          >
            ‹
          </button>
          <button
            type="button"
            onClick={() => step(1)}
            title="Next agent"
            className="pn-mono"
            style={stepButtonStyle()}
          >
            ›
          </button>
        </div>
        <div style={{ flex: 1, minWidth: 'var(--s-3)' }} />
        <span
          className="pn-mono"
          style={{ flex: '0 0 auto', fontSize: 'var(--size-data-s)', color: 'var(--text-muted)' }}
        >
          agent_{agent.id}
        </span>
        <span
          className="pn-mono"
          title={`t${tick}${phase ? ` · ${displayPhase(phase)}` : ''}`}
          style={{
            flex: '0 0 auto',
            fontSize: 'var(--size-data-s)',
            color: 'var(--text-primary)',
            whiteSpace: 'nowrap',
          }}
        >
          t{tick}
        </span>
      </div>

      <div
        className="pn-scroll"
        style={{
          display: 'flex',
          alignItems: 'stretch',
          borderBottom: 'var(--line-1) solid var(--border-line)',
          background: 'var(--surface-panel)',
          overflowX: 'auto',
        }}
      >
        {TABS.map((t) => {
          const active = t.key === tab;
          return (
            <button
              key={t.key}
              type="button"
              onClick={() => setSelection({ tab: t.key })}
              style={{
                padding: 'var(--s-3) var(--s-4)',
                background: 'transparent',
                border: 0,
                borderBottom: `var(--line-2) solid ${active ? `var(--f-${faction})` : 'transparent'}`,
                color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                fontWeight: active ? 'var(--w-bold)' : 'var(--w-regular)',
                fontSize: 'var(--size-data-m)',
                whiteSpace: 'nowrap',
                cursor: 'pointer',
              }}
            >
              {t.label}
            </button>
          );
        })}
      </div>

      <div
        className="pn-scroll"
        style={{ flex: 1, minHeight: 0, overflow: 'auto', background: 'var(--surface-canvas)' }}
      >
        {tab === 'context' && (
          <ContextTab
            runId={runId}
            branch={branch}
            agent={agent.id}
            tick={tick}
            beliefs={beliefs}
            world={world}
          />
        )}
        {tab === 'reasoning' && (
          <ReasoningTab runId={runId} branch={branch} agent={agent.id} tick={tick} />
        )}
        {tab === 'intent' && (
          <IntentTab agent={agent.id} tick={tick} phase={phase} events={branchEvents} />
        )}
        {tab === 'beliefs' && <BeliefsTab beliefs={beliefs} world={world} />}
        {tab === 'inbox' && (
          <InboxTab agent={agent.id} tick={tick} events={branchEvents} world={world} />
        )}
        {tab === 'trust' && <TrustTab agent={agent.id} trust={proj.trust} world={world} />}
        {tab === 'ledger' && <LedgerTab agent={agent.id} tick={tick} events={branchEvents} />}
      </div>
    </div>
  );
}
